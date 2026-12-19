using System.Diagnostics;
using System.Text;

namespace FrameCheck;

public static class MediaTools
{
    public const string Types = "*.mp4;*.mov;*.mkv;*.webm;*.m4v;*.avi;*.flv;*.ts;*.m2ts;*.mts;*.wmv;*.mpeg;*.mpg;*.3gp;*.mxf;*.f4v";
    // Never let a playlist or remote URL turn a local preview into a network request.
    private static readonly string[] Input = ["-protocol_whitelist","file","-format_whitelist",
        "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mpegtsraw,asf,asf_o,mpeg,flv,mxf,live_flv"];
    public static string Locate(string name)
    {
        string[] preferred=[Path.Combine(AppContext.BaseDirectory,"tools")];
        foreach(var dir in preferred.Concat((Environment.GetEnvironmentVariable("PATH")??"").Split(';')))
        {
            var folder=dir.Trim().Trim('"');
            if(!Path.IsPathFullyQualified(folder)||folder.StartsWith(@"\\")) continue;
            var file=Path.Combine(folder,name+".exe");
            if(File.Exists(file)) return file;
        }
        throw new FileNotFoundException("找不到 "+name+".exe。请确认本机 FFmpeg 工具路径，或将其放入程序旁的 tools 文件夹。");
    }
    private static ProcessStartInfo Command(string name, IEnumerable<string> args)
    {
        var c=new ProcessStartInfo(Locate(name)) {
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,
            StandardErrorEncoding=Encoding.UTF8, StandardOutputEncoding=Encoding.UTF8
        };
        c.Environment.Remove("FFREPORT");
        c.Environment["AV_LOG_FORCE_NOCOLOR"]="1";
        foreach(string arg in args) c.ArgumentList.Add(arg);
        return c;
    }
    public static void Stop(Process process)
    {
        try { if(!process.HasExited) process.Kill(); }
        catch (InvalidOperationException) {}
        catch (System.ComponentModel.Win32Exception) {}
    }

    private static async Task<string> Run(string tool, string[] args, string failure, CancellationToken cancel,
        Action<string>? onLog=null, Action<string>? onText=null, Stream? binary=null, int timeout=0)
    {
        using var limit=CancellationTokenSource.CreateLinkedTokenSource(cancel);
        if(timeout>0) limit.CancelAfter(TimeSpan.FromSeconds(timeout));
        limit.Token.ThrowIfCancellationRequested();
        using var proc=new Process{StartInfo=Command(tool,args)};
        proc.Start();
        using var reg=limit.Token.Register(()=>Stop(proc));
        string? error=null;
        string output="";
        async Task Log()
        {
            while(await proc.StandardError.ReadLineAsync().ConfigureAwait(false) is { } line)
            {
                if(error==null && (line.Contains("[error]")||line.Contains("[fatal]")||tool=="ffprobe"))
                    error=line.Length>200?line[..200]:line;
                onLog?.Invoke(line);
            }
        }
        async Task Data()
        {
            if(binary!=null) await proc.StandardOutput.BaseStream.CopyToAsync(binary).ConfigureAwait(false);
            else if(onText!=null)
            {
                while(await proc.StandardOutput.ReadLineAsync().ConfigureAwait(false) is { } line) onText(line);
            }
            else output=await proc.StandardOutput.ReadToEndAsync().ConfigureAwait(false);
        }
        try
        {
            await Task.WhenAll(Log(),Data(),proc.WaitForExitAsync()).ConfigureAwait(false);
            cancel.ThrowIfCancellationRequested();
            if(limit.IsCancellationRequested) throw new TimeoutException("读取超时。请检查文件和本地磁盘后重试。");
            if(proc.ExitCode!=0 || error!=null)
            {
                var ex=new InvalidDataException(failure);
                ex.Data["诊断"]=error??"退出代码 "+proc.ExitCode;
                throw ex;
            }
            return output;
        }
        finally { Stop(proc); }
    }

    public static async Task<Movie> Probe(string path,CancellationToken cancel)
    {
        if(!Path.IsPathFullyQualified(path) || path.StartsWith(@"\\") || path.StartsWith("//") ||
           !Types.Split(';').Contains("*"+Path.GetExtension(path),StringComparer.OrdinalIgnoreCase))
            throw new InvalidDataException("请选择一个本地视频文件，支持 MP4、MOV、MKV、WebM 等格式。");
        var file=new FileInfo(path);
        if(new DriveInfo(file.Directory!.Root.FullName).DriveType==DriveType.Network)
            throw new InvalidDataException("请先将网络视频复制到本地磁盘。");
        if(!file.Exists) throw new InvalidDataException("文件不存在或无法读取。请检查文件位置和权限。");
        if(file.Length==0) throw new InvalidDataException("文件是空的，请检查是否导出完整。");
        var result=await Run("ffprobe",["-v","error","-show_entries",
            "format=duration,format_name,start_time:stream=index,codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,start_time,duration,channels,channel_layout,sample_rate,sample_aspect_ratio:stream_tags=rotate,language:stream_side_data=rotation:stream_disposition=default,attached_pic",
            "-of","json",..Input,"-i",file.FullName],
            "无法识别视频。文件可能损坏、未写完或封装不受支持。",cancel,timeout:25).ConfigureAwait(false);
        return Movie.Read(file,result);
    }

    public static async Task<Inspection> Inspect(Movie m, Rules rules, IProgress<double>? progress,CancellationToken cancel)
    {
        m.CheckUnchanged();
        var graph=new List<string> {
            $"[0:{m.Index}]blackdetect@b=d=0:pic_th=0.98:pix_th=0.08,"+
            "metadata@bs=mode=print:key=lavfi.black_start,metadata@be=mode=print:key=lavfi.black_end,"+
            "freezedetect@fz=n=0.001:d="+Fmt.Num(Math.Max(.005,rules.Freeze-Math.Max(.1,2*m.Step)))+"[v]"
        };
        var maps=new List<string>{"-map","[v]"};
        foreach(var a in m.Audio)
        {
            graph.Add($"[0:{a.Index}]silencedetect@a{a.Number}=n=-45dB:d={Fmt.Num(Math.Max(.01,rules.Silence-.01))}[a{a.Number}]");
            maps.AddRange(["-map",$"[a{a.Number}]"]);
        }
        var detector=new Detector(m,rules);
        var frames=new List<double>();
        int shown=-1;
        void Frame(string data)
        {
            if(!data.StartsWith("pic=")) return;
            double t=Fmt.Parse(data[4..],double.NaN);
            if(!double.IsFinite(t)) return;
            t=Math.Max(0,t);
            if(frames.Count==0 || t>frames[^1]) frames.Add(t);
            int pc=m.Duration<=0?0:Math.Min(99,(int)(t*100/m.Duration));
            if(pc>shown) { progress?.Report(pc); shown=pc; }
        }
        await Run("ffmpeg",["-nostdin","-nostats","-loglevel","level+info","-xerror","-abort_on","empty_output_stream",
            "-threads","4","-filter_complex_threads","3","-noautorotate",..Input,"-i",m.FileName,
            "-filter_complex",string.Join(';',graph),..maps,"-map_metadata","-1",
            "-stats_mux_pre:v:0","pipe:1","-stats_mux_pre_fmt:v:0","pic={t}",
            "-fps_mode:v","passthrough","-enc_time_base:v","filter","-f","null","-"],
            "解码未完成，未生成结论。请检查文件是否完整以及 FFmpeg 版本。",cancel,
            detector.Read,Frame).ConfigureAwait(false);
        m.CheckUnchanged();
        var inspection=detector.Finish(frames);
        progress?.Report(100);
        return inspection;
    }
    // A tiny preroll compensates for rounded frame timestamps while still landing on the requested frame.
    public static async Task<byte[]> Still(Movie m,double position,CancellationToken cancel)
    {
        m.CheckUnchanged();
        using var bytes=new MemoryStream();
        var seek=Math.Max(0,position-Math.Min(.00025,m.Step*.1));
        await Run("ffmpeg",["-hide_banner","-nostdin","-loglevel","level+error","-threads","3","-filter_threads","2",
            "-ss",seek.ToString("0.######",Fmt.Inv),..Input,"-i",m.FileName,"-map",$"0:{m.Index}",
            "-frames:v","1","-an","-sn","-vf","scale=1240:800:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1",
            "-threads:v","2","-q:v","3","-c:v","mjpeg","-f","image2pipe","pipe:1"],
            "无法预览这一帧，请尝试邻近时间点。",cancel,binary:bytes,timeout:18).ConfigureAwait(false);
        if(bytes.Length==0) throw new InvalidDataException("这一时间点没有可解码的画面。");
        return bytes.ToArray();
    }
    public static async Task Play(Movie movie,double position,Track? audio,CancellationToken cancel)
    {
        movie.CheckUnchanged();
        var ratio=movie.AspectX/(double)movie.AspectY;
        int width=(int)Math.Clamp(620*ratio,130,960),height=(int)Math.Clamp(960/ratio,125,620);
        var c=Command("ffplay",["-hide_banner","-loglevel","level+error","-autoexit","-window_title","片检  ·  片段回放",
             "-ss",Fmt.Num(Math.Max(0,position-.75)),"-t","8","-volume","50","-sn","-vst",movie.Index.ToString(),
             "-x",width.ToString(),"-y",height.ToString(),..(audio==null?new[]{"-an"}:new[]{"-ast",audio.Index.ToString()}),
             ..Input,"-i",movie.FileName]);
        using var player=new Process{StartInfo=c};
        cancel.ThrowIfCancellationRequested();
        player.Start();
        using var reg=cancel.Register(()=>Stop(player));
        var err=player.StandardError.ReadToEndAsync();
        var stdout=player.StandardOutput.ReadToEndAsync();
        await player.WaitForExitAsync().ConfigureAwait(false);
        await stdout.ConfigureAwait(false);
        var log=await err.ConfigureAwait(false);
        cancel.ThrowIfCancellationRequested();
        if(player.ExitCode!=0 || log.Contains("[fatal]") || log.Contains("[error]"))
        {
            var ex=new InvalidDataException("片段回放异常。请确认存在可用的音频输出设备和 FFplay。");
            ex.Data["诊断"]=log;
            throw ex;
        }
    }
}
