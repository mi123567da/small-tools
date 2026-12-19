"""分析用户指定的单个音频文件，生成电平报告、频段表和图表。"""

import argparse
import math
from pathlib import Path

try:
    import matplotlib
    import numpy as np
    import pandas as pd
    import soundfile as sf
    from scipy import signal

    matplotlib.use("Agg")
    from matplotlib import font_manager, pyplot as plt
except (ImportError, OSError) as exc:
    raise SystemExit(
        f"无法加载分析依赖，请检查 requirements.txt 和 libsndfile 的安装情况。\n{exc}"
    ) from None


def dbfs(x: float) -> float:
    return 20.0 * math.log10(x) if x > 0 else -math.inf


def safe_db_power(x: float) -> float:
    x = max(float(x), 1e-20)
    return 10.0 * math.log10(x)


def load_audio(path: Path):
    audio, sr = sf.read(path, dtype="float32", always_2d=True)
    if not audio.size:
        raise ValueError("音频中没有采样点。")
    if sr <= 100:
        raise ValueError("采样率过低，无法绘制频谱。")
    if not np.isfinite(audio).all():
        raise ValueError("音频含有无效采样值，请检查文件。")

    # 多声道取平均值，统一用单声道计算电平和频谱。
    return audio.mean(axis=1, dtype=np.float64), sr, audio.shape[1]


def trim_silence(mono: np.ndarray, sr: int, threshold_db_below_peak: float = 45.0):
    frame = int(sr * 0.03)
    hop = int(sr * 0.01)

    if len(mono) < frame:
        return mono

    rms_list = []
    starts = []

    for start in range(0, len(mono) - frame + 1, hop):
        chunk = mono[start:start + frame]
        rms = np.sqrt(np.mean(chunk ** 2))
        rms_list.append(rms)
        starts.append(start)

    rms_arr = np.array(rms_list)
    if len(rms_arr) == 0:
        return mono

    peak_rms = np.max(rms_arr)
    threshold = peak_rms * (10 ** (-threshold_db_below_peak / 20.0))

    active = rms_arr > threshold
    if not np.any(active):
        return mono

    first = starts[np.argmax(active)]
    last_index = len(active) - 1 - np.argmax(active[::-1])
    last = starts[last_index] + frame

    first = max(0, first - int(sr * 0.1))
    last = min(len(mono), last + int(sr * 0.1))

    return mono[first:last]


def relative_db(magnitude: np.ndarray):
    peak = magnitude.max()
    if peak == 0:
        return np.full_like(magnitude, -120.0)
    return 20 * np.log10(np.maximum(magnitude / peak, 1e-6))


def stft_analysis(mono: np.ndarray, sr: int):
    nperseg = 4096 if len(mono) >= 4096 else 2048
    noverlap = nperseg * 3 // 4
    # 仅频谱计算补零，避免短片段的窗长小于重叠长度。
    if len(mono) < nperseg:
        missing = nperseg - len(mono)
        mono = np.pad(mono, (missing // 2, missing - missing // 2))

    freqs, times, zxx = signal.stft(
        mono,
        fs=sr,
        window="hann",
        nperseg=nperseg,
        noverlap=noverlap,
        boundary=None,
        padded=False,
    )

    mag = np.abs(zxx)
    mean_power = np.mean(mag ** 2, axis=1)
    spectrum_db = relative_db(np.mean(mag, axis=1))
    smooth_db = signal.savgol_filter(spectrum_db, window_length=21, polyorder=3)
    return freqs, times, mag, mean_power, spectrum_db, smooth_db


def band_energy(freqs: np.ndarray, mean_power: np.ndarray):
    bands = [
        ("20-80 低频轰鸣/震动", 20, 80),
        ("80-150 低频厚度/近讲", 80, 150),
        ("150-250 厚度/胸腔", 150, 250),
        ("250-400 闷/压喉/含糊", 250, 400),
        ("400-800 盒子感/鼻音下部", 400, 800),
        ("800-1500 鼻音/塑料感", 800, 1500),
        ("1500-3000 咬字/存在感", 1500, 3000),
        ("3000-6000 清晰度/刺耳", 3000, 6000),
        ("6000-9000 齿音/金属感", 6000, 9000),
        ("9000-14000 空气感/底噪", 9000, 14000),
        ("14000-20000 超高频/噪声", 14000, 20000),
    ]

    valid = (freqs >= 20) & (freqs < 20000)
    total_power = np.sum(mean_power[valid])

    rows = []
    for name, lo, hi in bands:
        mask = (freqs >= lo) & (freqs < hi)
        ratio = np.sum(mean_power[mask]) / total_power if total_power > 0 else 0.0
        rows.append({
            "band": name,
            "low_hz": lo,
            "high_hz": hi,
            "energy_percent": ratio * 100,
            "energy_db_relative_total": safe_db_power(ratio),
        })

    return pd.DataFrame(rows)


def find_spectrum_peaks(freqs: np.ndarray, spectrum_db: np.ndarray, smooth_db: np.ndarray):
    mask = (freqs >= 60) & (freqs <= 10000)
    f = freqs[mask]
    raw = spectrum_db[mask]

    # 在平滑曲线上找峰，忽略图表下限以下的噪声。
    peaks, props = signal.find_peaks(smooth_db[mask], height=-80, prominence=2.0, distance=8)

    rows = []
    for i, peak_idx in enumerate(peaks):
        # 在相邻频点读取实际频率和电平，避免平滑压低窄峰。
        start = max(0, peak_idx - 4)
        idx = start + np.argmax(raw[start:peak_idx + 4])
        if raw[idx] < -80:
            continue
        rows.append({
            "freq_hz": float(f[idx]),
            "relative_db": float(raw[idx]),
            "prominence_db": float(props["prominences"][i]),
        })

    df = pd.DataFrame(rows, columns=["freq_hz", "relative_db", "prominence_db"])
    if df.empty:
        return df

    # 优先看突兀程度和高度
    df = df.sort_values(["prominence_db", "relative_db"], ascending=False).head(12)
    return df.reset_index(drop=True)


def make_recommendations(band_df: pd.DataFrame, peak_df: pd.DataFrame, sr: int):
    if not band_df["energy_percent"].any():
        return ["分析频段内没有可测能量，暂不提供均衡建议。"]

    # 保留人声试听的经验阈值。没有完整覆盖的高频段不参与判断。
    pct = band_df.set_index("low_hz")["energy_percent"]
    recs = []
    if pct[20] > 3.0:
        recs.append("有低频轰鸣时，可试 90 到 110 Hz 低切，斜率 12 dB/oct。")
    if pct[80] > 6.0:
        recs.append("近讲声音太厚时，可在 120 Hz 附近动态衰减 2 到 4 dB，Q 取 3。")
    if pct[250] > 10.0:
        recs.append("声音发闷时，可在 280 Hz 附近试减 4 到 6 dB，Q 取 2。")
    if pct[400] > 14.0:
        recs.append("声音有箱体共鸣时，可在 550 Hz 附近试减 1.5 到 3 dB，Q 取 2。")
    if pct[800] > 12.0:
        recs.append("鼻音明显时，可在 800 Hz 或 1 kHz 附近试减 1.5 到 3 dB，Q 取 2.5。")
    if sr >= 12000 and pct[3000] < 10.0:
        recs.append("咬字不清时，可在 3.2 kHz 附近试加 0.5 到 1 dB，Q 取 1。")
    if sr >= 18000 and pct[6000] > 8.0:
        recs.append("齿音突出时，可在 6.5 到 7 kHz 动态衰减 2 到 4 dB，Q 取 4。")

    for row in peak_df.head(6).itertuples():
        if row.prominence_db < 3:
            continue
        hz = row.freq_hz
        if 200 <= hz <= 400:
            recs.append(f"{hz:.0f} Hz 附近有峰值，可试听衰减 3 到 6 dB 的效果。")
        elif 500 <= hz < 900:
            recs.append(f"{hz:.0f} Hz 附近有峰值，可试听衰减 1.5 到 3 dB 的效果。")
        elif 900 <= hz <= 1800:
            recs.append(f"{hz:.0f} Hz 附近有峰值，可试听衰减 1 到 2 dB 的效果。")
        elif 5000 <= hz <= 8000:
            recs.append(f"{hz:.0f} Hz 附近有峰值，可试听动态衰减 2 到 4 dB 的效果。")

    return recs or ["没有明显需要调整的频段，建议先听原声。"]


def band_labels(band_df):
    """优先选择能显示全部中文标签的字体，缺少字形时只标频率。"""
    labels = band_df["band"].tolist()
    families = (
        "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Noto Sans SC",
        "Source Han Sans SC", "WenQuanYi Zen Hei", "SimHei", "SimSun",
    )
    chars = set("".join(labels))
    for family in families:
        props = font_manager.FontProperties(family=[family])
        try:
            path = font_manager.findfont(props, fallback_to_default=False)
            font = font_manager.get_font(path)
        except (ValueError, OSError, RuntimeError):
            continue
        if all(font.get_char_index(ord(ch)) for ch in chars):
            return labels, font_manager.FontProperties(fname=path)
    return [f"{r.low_hz}-{r.high_hz} Hz" for r in band_df.itertuples()], None


def plot_outputs(out_dir, mono, sr, freqs, times, mag, spectrum_db, smooth_db, band_df):
    def save(name):
        try:
            with (out_dir / name).open("xb") as stream:
                plt.savefig(stream, format="png", dpi=160, metadata={"Software": None})
        finally:
            plt.close()

    # 1. 波形
    t = np.arange(len(mono)) / sr
    plt.figure(figsize=(14, 4))
    plt.plot(t, mono, linewidth=0.8)
    plt.title("Waveform")
    plt.xlabel("Time (s)")
    plt.ylabel("Amplitude")
    plt.tight_layout()
    save("01_waveform.png")

    # 2. 平均频谱
    plt.figure(figsize=(14, 6))
    plt.semilogx(freqs[1:], spectrum_db[1:], linewidth=1.0, label="Average spectrum")
    plt.semilogx(freqs[1:], smooth_db[1:], linewidth=1.5, label="Smoothed")
    plt.xlim(20, min(20000, sr / 2))
    plt.ylim(-80, 3)
    plt.grid(True, which="both", linestyle="--", linewidth=0.5)
    plt.title("Average Spectrum, max = 0 dB" if mag.any() else "Average Spectrum (silence)")
    plt.xlabel("Frequency (Hz)")
    plt.ylabel("Relative level (dB)")
    plt.legend()
    plt.tight_layout()
    save("02_average_spectrum.png")

    # 3. 频谱图
    # 显式给出每一帧的左右边界，只有一帧时也能画出图像。
    time_edges = np.r_[0, (times[:-1] + times[1:]) / 2, len(mono) / sr]
    freq_edges = np.r_[(freqs[:-1] + freqs[1:]) / 2, sr / 2]
    plt.figure(figsize=(14, 6))
    plt.pcolormesh(
        time_edges, freq_edges, relative_db(mag)[1:],
        shading="flat", vmin=-80, vmax=0,
    )
    plt.yscale("log")
    plt.ylim(50, min(16000, sr / 2))
    plt.title("Spectrogram")
    plt.xlabel("Time (s)")
    plt.ylabel("Frequency (Hz)")
    plt.colorbar(label="dB")
    plt.tight_layout()
    save("03_spectrogram.png")

    # 4. 频段能量柱状图
    plt.figure(figsize=(14, 5))
    labels, font = band_labels(band_df)
    values = band_df["energy_percent"].tolist()
    plt.bar(range(len(values)), values)
    plt.ylim(bottom=0, top=max(1.0, max(values) * 1.05))
    plt.xticks(range(len(values)), labels, rotation=40, ha="right", fontproperties=font)
    plt.title("Band Energy Percentage")
    plt.ylabel("Energy Percent (%)")
    plt.tight_layout()
    save("04_band_energy.png")


def analyze_audio(path: Path, out_dir: Path):
    if not path.is_file():
        raise ValueError("请指定一个已存在的音频文件。")
    if out_dir.exists() or out_dir.is_symlink():
        raise FileExistsError("输出路径已存在，请用 -o 指定新的目录。")
    if not out_dir.parent.is_dir():
        raise ValueError("输出目录的上一级目录不存在。")

    mono, sr, channels = load_audio(path)
    duration = len(mono) / sr
    mono_trimmed = trim_silence(mono, sr)

    peak = float(np.max(np.abs(mono_trimmed)))
    rms = float(np.sqrt(np.mean(mono_trimmed ** 2)))
    crest = f"{dbfs(peak / rms):.2f} dB" if rms else "不适用"
    clipped = int(np.sum(np.abs(mono_trimmed) >= 0.999))

    freqs, times, mag, mean_power, spectrum_db, smooth_db = stft_analysis(mono_trimmed, sr)
    band_df = band_energy(freqs, mean_power)
    peak_df = find_spectrum_peaks(freqs, spectrum_db, smooth_db)
    recs = make_recommendations(band_df, peak_df, sr)

    # 独占新目录和文件，即使两个进程同时分析也不会覆盖彼此。
    out_dir.mkdir()
    band_df.to_csv(out_dir / "band_energy.csv", mode="x", index=False, encoding="utf-8-sig")
    peak_df.to_csv(out_dir / "spectrum_peaks.csv", mode="x", index=False, encoding="utf-8-sig")
    plot_outputs(out_dir, mono_trimmed, sr, freqs, times, mag, spectrum_db, smooth_db, band_df)

    with (out_dir / "report.txt").open("x", encoding="utf-8") as f:
        f.write("音频分析报告\n")
        f.write("=" * 60 + "\n\n")
        f.write(f"采样率　{sr} Hz\n")
        f.write(f"声道数　{channels}\n")
        f.write(f"总时长　{duration:.3f} 秒\n")
        f.write(f"分析有效时长　{len(mono_trimmed) / sr:.3f} 秒\n")
        if channels > 1:
            f.write("各声道已取平均值，反相信号可能抵消。\n")
        if len(mono_trimmed) < 2048:
            f.write("片段较短，频谱计算时已补零，频率判断仅供参考。\n")

        f.write("\n音量信息\n")
        f.write("-" * 60 + "\n")
        f.write(f"Peak　{dbfs(peak):.2f} dBFS\n")
        f.write(f"RMS　{dbfs(rms):.2f} dBFS\n")
        f.write(f"Crest Factor　{crest}\n")
        f.write(f"疑似削波采样点　{clipped}\n\n")
        if peak == 0:
            f.write("分析信号为静音，-inf 表示电平为负无穷。\n\n")
        elif dbfs(peak) > -1:
            f.write("峰值接近 0 dBFS，建议给后续处理留出 3 到 6 dB 余量。\n\n")
        elif dbfs(peak) < -12:
            f.write("峰值偏低，可检查录音或导出音量。\n\n")

        f.write("频段能量\n")
        f.write("-" * 60 + "\n")
        for row in band_df.itertuples():
            f.write(f"{row.band}　{row.energy_percent:.2f}%\n")

        f.write("\n主要频谱峰值\n")
        f.write("-" * 60 + "\n")
        if peak_df.empty:
            f.write("没有检测到明显的局部峰值。\n")
        for row in peak_df.itertuples():
            f.write(f"{row.freq_hz:.1f} Hz　相对电平 {row.relative_db:.2f} dB"
                    f"　突出度 {row.prominence_db:.2f} dB\n")

        f.write("\n人声均衡试听建议\n")
        f.write("-" * 60 + "\n")
        for i, rec in enumerate(recs, 1):
            f.write(f"{i}. {rec}\n")
        f.write("频段占比受音源和录音条件影响，调整前后请在相近音量下试听。\n")


def main():
    parser = argparse.ArgumentParser(description="分析一个指定的音频文件，生成中文报告、CSV 和 PNG。")
    parser.add_argument("audio", type=Path, metavar="音频文件", help="例如 WAV 或 FLAC 文件")
    parser.add_argument("-o", "--output", type=Path, metavar="新目录",
                        help="默认在音频旁新建「文件名_analysis」目录")
    args = parser.parse_args()
    output = args.output or args.audio.parent / f"{args.audio.stem}_analysis"
    try:
        analyze_audio(args.audio, output)
    except (ValueError, OSError, RuntimeError) as exc:
        parser.exit(1, f"分析失败，{exc}\n")
    print(f"分析完成，请打开「{output.name}」中的 report.txt。")


if __name__ == "__main__":
    main()
