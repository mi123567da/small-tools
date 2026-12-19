global using System.IO;
global using System.Globalization;
using System.Text.Json;

namespace FrameCheck;

public enum Kind { Black, Freeze, Silence }

public sealed record Rules(double Black = .12, double Freeze = 2, double Silence = 2)
{
    private string BlackLabel(string unit) => Black == 0 ? "黑帧 ≥ 1 帧" : $"黑帧 ≥ {Fmt.Num(Black)} {unit}";
    public string Summary => $"{BlackLabel("s")}     静帧 ≥ {Fmt.Num(Freeze)} s     静音 ≥ {Fmt.Num(Silence)} s";
    public string Details => $"{BlackLabel("秒")}（至少 98% 像素，亮度阈值 8%）　" +
        $"静帧 ≥ {Fmt.Num(Freeze)} 秒（差异阈值 0.001）　静音 ≥ {Fmt.Num(Silence)} 秒（每轨所有声道低于 −45 dB）";
    public double Get(Kind k) => k switch { Kind.Black => Black, Kind.Freeze => Freeze, _ => Silence };
}
public static class Fmt
{
    public static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    public static double Parse(string? s, double fallback=0) =>
        double.TryParse(s, NumberStyles.Float, Inv, out var n) && double.IsFinite(n) ? n : fallback;
    public static string Num(double d) => d.ToString("0.###",Inv);
    public static string Time(double d)
    {
        var n = (long)Math.Round(Math.Max(0,d) * 1000,MidpointRounding.AwayFromZero);
        return (n>=3600000 ? $"{n/3600000:00}:" : "") + $"{n/60000%60:00}:{n/1000%60:00}.{n%1000:000}";
    }
    public static string Size(long bytes) => bytes >= 1073741824 ? $"{bytes/1073741824d:0.##} GB" :
        bytes >= 1048576 ? $"{bytes/1048576d:0.##} MB" : $"{bytes/1024d:0.#} KB";
    public static string Ratio(long x,long y)
    {
        long a=x,b=y;
        while (b>0) { (a,b)=(b,a%b); }
        return (x/a<1000 && y/a<1000) ? $"{x/a}:{y/a}" : $"{Num(x/(double)y)}:1";
    }
}

public sealed class Issue(Kind kind, double start, double end, int audio = 0) : System.ComponentModel.INotifyPropertyChanged
{
    public Kind Type { get; } = kind;
    public int Audio { get; } = audio;
    public double Start { get; } = start;
    public double End { get; } = end;
    public double Length => End - Start;
    public event System.ComponentModel.PropertyChangedEventHandler? PropertyChanged;
    private int verdict;
    public int VerdictIndex
    {
        get=>verdict;
        set { verdict=value; PropertyChanged?.Invoke(this,new(nameof(Verdict))); }
    }
    public string Verdict => VerdictIndex switch { 1 => "需修改", 2 => "符合预期", _ => "待复核" };
    public string Label => Type switch {Kind.Black => "黑帧",Kind.Freeze => "长静帧",_ => "长静音" };
    public string Title => Label + (Audio == 0 ? "" : $" · 音轨 {Audio}");
    public string Range => $"{Fmt.Time(Start)}  –  {Fmt.Time(End)}";
    public string SpanText => $"{Fmt.Num(Length)} 秒";
    public string Color => Type switch {Kind.Black => "#FFB66C",Kind.Freeze => "#B59BFF",_ => "#6CCBFF" };
}
public sealed record Track(int Number, int Index, string Codec, int Channels, int Rate, string Language,
                          bool IsDefault, double Start, double Duration)
{
    public string Layout => Channels switch { 1 => "单声道", 2 => "立体声", >2 => $"{Channels} 声道", _ => "声道未知" };
    public string Summary => $"{Codec} · {Layout}";
    public string Info => $"音轨 {Number}   {Summary} · {Fmt.Num(Rate/1000d)} kHz" +
        (Language is "" or "und" ? "" : " · "+Language) + (IsDefault ? " · 默认" : "");
    public string Full => Info + (Start>.05 ? " · 起点 "+Fmt.Time(Start) : "") +
        (Duration>0 ? " · 时长 "+Fmt.Time(Duration) : "");
}
public sealed class Movie
{
    public required string FileName { get; init; }
    public string Name => Path.GetFileName(FileName);
    public long Size { get; init; }
    public DateTime WriteDate { get; init; }
    public string Codec { get; init; } = "";
    public int Index, VideoCount, Width, Height, SarX, SarY, Rotation;
    public double Fps, NominalFps, Duration, VideoStart, VideoDuration;
    public List<Track> Audio { get; init; } = [];
    public Track? MainTrack => Audio.FirstOrDefault(a=>a.IsDefault) ?? Audio.FirstOrDefault();
    public double Step => Fps is >0 and <1000 ? 1.0/Fps : .04;
    public bool Swap => Math.Abs(Rotation)%180 == 90;
    public int DisplayW => Swap ? Height : Width;
    public int DisplayH => Swap ? Width : Height;
    public string Dimensions => $"{DisplayW} × {DisplayH}";
    public string Encoded => $"{Width} × {Height}";
    public long AspectX => Swap ? Height*(long)SarY : Width*(long)SarX;
    public long AspectY => Swap ? Width*(long)SarX : Height*(long)SarY;
    public string Shape => (AspectX==AspectY?"方形":AspectX>AspectY?"横屏":"竖屏") + " " + Fmt.Ratio(AspectX,AspectY);
    public string Angle => Rotation==0 ? "0°" : Math.Abs(Rotation)==180 ? "180°" :
        $"{Math.Abs(Rotation)}° " + (Rotation>0 ? "逆时针" : "顺时针");
    public string Rate => Fps > 0 ? Fmt.Num(Fps)+" fps" : "未知";
    public string AudioDetails => Audio.Count==0 ? "无音轨，已跳过静音检查" : string.Join("\n", Audio.Select(a=>a.Full));
    public string DisplayDetails => $"编码 {Encoded} · 像素比 {SarX}:{SarY}\n显示 {Dimensions} · {Shape} · 旋转 {Angle}";
    public void CheckUnchanged()
    {
        var f=new FileInfo(FileName);
        if(!f.Exists || f.Length!=Size || f.LastWriteTimeUtc!=WriteDate)
            throw new InvalidDataException("源文件已移动或有改动。请重新打开视频。");
    }

    public static Movie Read(FileInfo file,string json)
    {
        using var doc=JsonDocument.Parse(json);
        static JsonElement Get(JsonElement e,string key) =>
            e.ValueKind==JsonValueKind.Object && e.TryGetProperty(key,out var p)?p:default;
        static string Str(JsonElement e,string key) => Get(e,key).ToString();
        static int Int(JsonElement e,string key) => int.TryParse(Str(e,key),out var i) ? i:0;
        static double Num(JsonElement e,string key,double d=0) => Fmt.Parse(Str(e,key),d);
        static bool Default(JsonElement e) => Int(Get(e,"disposition"),"default")==1;
        static double Fraction(string s)
        {
            var p=s.Split('/');
            return p.Length==2 && Fmt.Parse(p[1])>0 ? Fmt.Parse(p[0])/Fmt.Parse(p[1]) : 0;
        }
        var streams=Get(doc.RootElement,"streams").EnumerateArray().ToList();
        var videos=streams.Where(s=>Str(s,"codec_type")=="video" &&
            Int(Get(s,"disposition"),"attached_pic")==0 && Int(s,"width")>0 && Int(s,"height")>0)
            .OrderByDescending(Default).ThenByDescending(s=>(long)Int(s,"width")*Int(s,"height")).ToList();
        if(videos.Count==0) throw new InvalidDataException("没有可检查的视频画面。请选有视频轨的文件。");
        var v=videos[0];
        var format=Get(doc.RootElement,"format");
        double offset=Num(format,"start_time");
        double Start(JsonElement e) => Math.Max(0,Num(e,"start_time",offset)-offset);
        var audio=streams.Where(s=>Str(s,"codec_type")=="audio").Select((s,i)=>new Track(i+1,Int(s,"index"),
            Str(s,"codec_name").ToUpperInvariant(),Int(s,"channels"),Int(s,"sample_rate"),Str(Get(s,"tags"),"language"),
            Default(s),Start(s),Num(s,"duration"))).ToList();
        var sar=Str(v,"sample_aspect_ratio").Split(':');
        if(sar.Length!=2 || !int.TryParse(sar[0],out int sx) || !int.TryParse(sar[1],out int sy) || sx<=0 || sy<=0)
            sx=sy=1;
        int rot=Int(Get(v,"tags"),"rotate");
        var side=Get(v,"side_data_list");
        if(side.ValueKind==JsonValueKind.Array)
            foreach(var entry in side.EnumerateArray())
                if(Get(entry,"rotation").ValueKind!=JsonValueKind.Undefined) rot=Int(entry,"rotation");
        rot%=360;
        if(rot>180) rot-=360;
        if(rot< -180) rot+=360;
        var avg=Fraction(Str(v,"avg_frame_rate"));
        var nominal=Fraction(Str(v,"r_frame_rate"));
        var m=new Movie {
            FileName=file.FullName,Size=file.Length,WriteDate=file.LastWriteTimeUtc,Codec=Str(v,"codec_name").ToUpperInvariant(),
            Index=Int(v,"index"),VideoCount=videos.Count,Width=Int(v,"width"),Height=Int(v,"height"),
            SarX=sx,SarY=sy,Rotation=rot, Fps=avg>0 ? avg:nominal,NominalFps=nominal,
            Duration=Num(format,"duration"),VideoStart=Start(v),VideoDuration=Num(v,"duration"),Audio=audio
        };
        if(m.Duration<=0) m.Duration=Math.Max(m.VideoStart+m.VideoDuration,audio.Select(a=>a.Start+a.Duration).DefaultIfEmpty().Max());
        if(m.Duration>31536000) throw new InvalidDataException("文件中的时长异常，请检查视频封装。");
        return m;
    }
}

public sealed record Inspection(Movie Movie, Rules Rules, List<Issue> Items,
                                List<double> Frames, double End, bool Variable, string Version, DateTime Created)
{
    public string ActualRate => Frames.Count>1 && End>Frames[0] ? Fmt.Num(Frames.Count/(End-Frames[0]))+" fps" : Movie.Rate;
    public string FrameMode => Frames.Count<3 ? "样本帧不足" : Variable ? "帧间隔有变化" : "帧间隔稳定";
    public string Summary => $"共 {Items.Count} 处候选　待复核 {Items.Count(i=>i.VerdictIndex==0)}　" +
        $"需修改 {Items.Count(i=>i.VerdictIndex==1)}　符合预期 {Items.Count(i=>i.VerdictIndex==2)}";
    public IEnumerable<string> Notes()
    {
        if(Movie.Audio.Count==0) yield return "无音轨，已跳过静音检查。请确认是否需要配音或音乐。";
        if(Movie.VideoCount>1) yield return $"含 {Movie.VideoCount} 条视频轨，仅检查主视频流 #{Movie.Index}。";
        if(Movie.Rotation%90!=0) yield return "旋转角度非直角，显示尺寸未按外接矩形换算。";
        if(Movie.Duration-End>Math.Max(.15,Movie.Step*2)) yield return $"画面约在 {Fmt.Time(End)} 结束，早于文件结尾。";
        if(Frames[0]>.15) yield return $"首帧出现在 {Fmt.Time(Frames[0])}。";
        foreach(var tr in Movie.Audio)
        {
            if(tr.Start>.15) yield return $"音轨 {tr.Number} 在 {Fmt.Time(tr.Start)} 才开始，未把缺失部分当成静音。";
            if(tr.Duration>0 && Movie.Duration-tr.Start-tr.Duration>.15)
                yield return $"音轨 {tr.Number} 在 {Fmt.Time(tr.Start+tr.Duration)} 已结束。";
        }
    }
    // Use a real decoded timestamp. Floating point roundoff must not skip a cut.
    public int FrameIndex(double t)
    {
        int i=Frames.BinarySearch(t+.0001);
        return Math.Clamp(i>=0?i:~i-1,0,Frames.Count-1);
    }
}
