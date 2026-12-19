using System.Text.RegularExpressions;

namespace FrameCheck;

internal sealed class Detector(Movie movie,Rules rules)
{
    private readonly List<Issue> raw=[];
    private readonly Dictionary<(Kind,int),double> pending=[];
    private string version="";
    private static readonly Regex Event=new(
        @"^\[(?:metadata@(?:bs|be)|freezedetect@fz|silencedetect@a(?<track>\d+)) @ [^\]]+\]\s+(?:\[info\]\s+)?(?:lavfi\.(?:freezedetect\.)?)?(?<type>black|freeze|silence)_(?<edge>start|end)[:=]\s*(?<time>[\d.eE+-]+)",
        RegexOptions.CultureInvariant|RegexOptions.Compiled);
    public void Read(string line)
    {
        if(line.StartsWith("[info] ffmpeg version ")) version=line.Split(' ').ElementAtOrDefault(3)?.Split('-')[0]??"";
        if(line.Length<10||line[0]!='['||line[1] is not ('s' or 'm' or 'f')) return;
        var hit=Event.Match(line);
        if(!hit.Success) return;
        var kind=hit.Groups["type"].Value switch {"black"=>Kind.Black,"freeze"=>Kind.Freeze,_=>Kind.Silence};
        _=int.TryParse(hit.Groups["track"].Value,out int tr);
        var key=(kind,tr);
        var at=Math.Max(0,Fmt.Parse(hit.Groups["time"].Value));
        if(hit.Groups["edge"].Value=="start") pending.TryAdd(key,at);
        else if(pending.Remove(key,out var start)) raw.Add(new Issue(kind,start,at,tr));
    }

    public Inspection Finish(List<double> frames)
    {
        if(frames.Count==0) throw new InvalidDataException("没有读到可用视频帧。请检查源文件或更新 FFmpeg。");
        double typical=movie.Step;
        bool variable=false;
        if(frames.Count>2)
        {
            var first=frames.Take(601).ToList();
            var gaps=first.Skip(1).Select((t,i)=>t-first[i]).OrderBy(x=>x).ToArray();
            typical=gaps[gaps.Length/2];
            for(int i=1;i<frames.Count;i++)
                if(Math.Abs(frames[i]-frames[i-1]-typical)>Math.Max(.0015,typical*.06)) { variable=true; break; }
        }
        double end=frames[^1]+typical;
        double stated=movie.VideoStart+movie.VideoDuration;
        if(movie.VideoDuration>0 && stated>frames[^1] && Math.Abs(stated-end)<Math.Max(.15,typical*2)) end=stated;
        else if(movie.Duration>frames[^1] && Math.Abs(movie.Duration-end)<.003) end=movie.Duration;
        if(movie.Duration<=0) movie.Duration=end;
        if(movie.VideoDuration>0 && stated-end>Math.Max(.5,typical*4))
            throw new InvalidDataException("画面提前中断，与视频轨时长不符。请检查文件是否损坏。");
        double AudioEnd(int n)
        {
            var a=movie.Audio[n-1];
            return a.Duration>0?a.Start+a.Duration:movie.Duration;
        }
        // Black end metadata only exists on the first subsequent non-black frame.
        // For a trailing run use the video end, never the last frame's start or a longer audio track.
        foreach(var (key,start) in pending)
            raw.Add(new Issue(key.Item1,start,key.Item2==0 ? end:AudioEnd(key.Item2),key.Item2));
        var list=new List<Issue>();
        var black=raw.Where(i=>i.Type==Kind.Black).OrderBy(i=>i.Start).ToList();
        void Include(Kind kind,double start,double stop,int tr=0)
        {
            stop=Math.Min(stop,tr==0 ? end:AudioEnd(tr));
            if(stop>start && stop-start+.0005>=rules.Get(kind)) list.Add(new Issue(kind,start,stop,tr));
        }
        foreach(var r in raw)
        {
            if(r.Type!=Kind.Freeze) { Include(r.Type,r.Start,r.End,r.Audio); continue; }
            // Remove black footage before applying the freeze threshold to surviving parts.
            var cursor=r.Start;
            foreach(var b in black)
            {
                if(b.End<=cursor) continue;
                if(b.Start>=r.End) break;
                Include(Kind.Freeze,cursor,b.Start);
                cursor=Math.Max(cursor,b.End);
            }
            Include(Kind.Freeze,cursor,r.End);
        }
        return new Inspection(movie,rules,list.OrderBy(i=>i.Start).ThenBy(i=>i.Type).ThenBy(i=>i.Audio).ToList(),
            frames,end,variable,version,DateTime.Now);
    }
}
