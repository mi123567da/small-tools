using System.Net;
using System.Text;

namespace FrameCheck;

public static class Report
{
    const string Caveat="候选需结合内容复核。转场、暗景、定格字幕、刻意留白可能触发提示，微小运动、噪声或底噪也可能使异常漏检。时间按文件起点计，区间不含结束时刻。";
    static IEnumerable<(string,string)> Facts(Inspection r)
    {
        var m=r.Movie;
        yield return ("文件",m.Name);
        yield return ("检查时间",r.Created.ToString("yyyy-MM-dd HH:mm:ss")+"　·　片检 1.0　·　FFmpeg "+r.Version);
        yield return ("画幅",m.Shape+"　·　显示 "+m.Dimensions+"　·　旋转 "+m.Angle);
        yield return ("视频",m.Codec+"　·　编码 "+m.Encoded+$"　·　像素比 {m.SarX}:{m.SarY}　·　{Fmt.Size(m.Size)}");
        yield return ("时长",Fmt.Time(m.Duration)+$"　·　视频帧数 {r.Frames.Count}");
        yield return ("帧率",r.Variable ? $"{r.ActualRate}（按画面时长计算）　·　{r.FrameMode}，流参数 {m.Rate}" : m.Rate+"（平均或标称）　·　"+r.FrameMode);
        yield return ("音轨",m.Audio.Count==0 ? "无音轨" : $"{m.Audio.Count} 条");
        foreach(var a in m.Audio) yield return ($"音轨 {a.Number}",a.Full.Split("   ").Last());
        foreach(var note in r.Notes()) yield return ("提示",note);
        yield return ("检查标准",r.Rules.Details);
    }
    static string Breakdown(Inspection r) =>
        $"黑帧 {r.Items.Count(i=>i.Type==Kind.Black)}　长静帧 {r.Items.Count(i=>i.Type==Kind.Freeze)}　长静音 {r.Items.Count(i=>i.Type==Kind.Silence)}";
    public static string Plain(Inspection r)
    {
        var b=new StringBuilder("片检 · 短视频质检报告\r\n\r\n");
        foreach(var (key,value) in Facts(r)) b.AppendLine(key+"　"+value);
        b.AppendLine().AppendLine(r.Summary).AppendLine(Breakdown(r)).AppendLine();
        b.AppendLine("序号\t类型\t开始\t结束\t持续时间\t复核结果");
        int i=0;
        foreach(var it in r.Items)
            b.AppendLine($"{++i:00}\t{it.Title}\t{Fmt.Time(it.Start)}\t{Fmt.Time(it.End)}\t{it.SpanText}\t{it.Verdict}");
        if(i==0) b.AppendLine("按当前标准未检出候选。");
        return b.AppendLine().AppendLine(Caveat).ToString();
    }
    public static string Html(Inspection r)
    {
        string H(string value)=>WebUtility.HtmlEncode(value);
        var b=new StringBuilder("""
<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>片检 · 短视频质检报告</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f0f4f4;color:#192830;font:15px/1.7 "Microsoft YaHei UI",sans-serif}
main{max-width:960px;background:white;margin:26px auto;padding:4% 5%;border-top:6px solid #1ba982}
header{display:flex;align-items:center;justify-content:space-between;gap:12px}
strong{color:#007a5e;font-size:22px}h1{font-size:23px;margin:0}h2{font-size:18px;margin:26px 0 6px}
dl{display:grid;grid-template-columns:6em auto;gap:6px;margin:24px 0}dt,footer{color:#5e6b76}
dd{margin:0;overflow-wrap:anywhere}.counts{background:#e4f7ef;color:#065742;padding:14px 18px;margin:18px 0;border-radius:9px}
table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
th,td{padding:10px 6px;border-bottom:1px solid #dce4e6;text-align:left;overflow-wrap:anywhere}
th{background:#f4f6f7}tr{break-inside:avoid}.v1{color:#b33910;font-weight:700}.v2{color:#007257}
footer{margin-top:24px;font-size:13px}@media(max-width:590px){table{font-size:12px}td,th{padding:6px 2px}body{font-size:14px}}
@media print{main{padding:0;margin:0;max-width:none}body{background:white;font-size:11pt}header{margin-top:14px}table{font-size:10pt}}
</style></head><body><main><header><strong>片检</strong><h1>短视频质检报告</h1></header><dl>
""");
        foreach(var (key,value) in Facts(r)) b.AppendLine($"<dt>{H(key)}</dt><dd>{H(value)}</dd>");
        b.AppendLine($"</dl><section class=\"counts\"><b>{H(r.Summary)}</b><br>{H(Breakdown(r))}</section>");
        b.AppendLine("<h2>复核明细</h2><table><thead><tr><th>序号</th><th>类型</th><th>开始</th><th>结束</th><th>持续时间</th><th>复核结果</th></tr></thead><tbody>");
        int i=0;
        foreach(var it in r.Items)
            b.AppendLine($"<tr><td>{++i:00}</td><td>{H(it.Title)}</td><td>{Fmt.Time(it.Start)}</td><td>{Fmt.Time(it.End)}</td><td>{H(it.SpanText)}</td><td class=\"v{it.VerdictIndex}\">{H(it.Verdict)}</td></tr>");
        if(i==0) b.AppendLine("<tr><td colspan=\"6\">按当前标准未检出候选。</td></tr>");
        return b.AppendLine($"</tbody></table><footer>{H(Caveat)}</footer></main></body></html>").ToString();
    }
    public static void Write(Inspection r,string path)
    {
        r.Movie.CheckUnchanged();
        var ext=Path.GetExtension(path).ToLowerInvariant();
        if(ext!=".html" && ext!=".txt") throw new InvalidDataException("报告格式仅支持 .html 或 .txt。");
        path=Path.GetFullPath(path);
        if(path.StartsWith(@"\\") || new DriveInfo(Path.GetPathRoot(path)!).DriveType==DriveType.Network ||
           path[2..].Contains(':')) throw new InvalidDataException("请选择本地文件夹。");
        string temp=Path.Combine(Path.GetDirectoryName(path)!,"."+Guid.NewGuid().ToString("N")+".tmp");
        try
        {
            File.WriteAllText(temp,ext==".txt"?Plain(r):Html(r),new UTF8Encoding(true));
            File.Move(temp,path,true);
        }
        finally { if(File.Exists(temp)) File.Delete(temp); }
    }
}
