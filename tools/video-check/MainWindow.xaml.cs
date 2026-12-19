using Microsoft.Win32;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
namespace FrameCheck;

public partial class MainWindow : Window
{
    private CancellationTokenSource? scan, pictureJob, player;
    private Rules rules=new();
    private Inspection? inspection;
    private string? lastFile;
    private int filter=-1;
    private Track? track;
    private double position;
    private bool dirty,closing;
    private Brush Mint => (Brush)FindResource("Mint");
    private static Visibility ShowIf(bool b)=>b ? Visibility.Visible:Visibility.Collapsed;
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd,int key,ref int value,int size);
    public MainWindow()
    {
        InitializeComponent();
        SourceInitialized+=(_,_)=>{
            int dark=1;
            DwmSetWindowAttribute(new WindowInteropHelper(this).Handle,20,ref dark,4);
        };
        Width=Math.Min(Width,SystemParameters.WorkArea.Width-16);
        Height=Math.Min(Height,SystemParameters.WorkArea.Height-16);
        Bar.Seek+=x=>{ Candidates.SelectedItem=null; Jump(x,90); };
        ThresholdText.Text=rules.Summary;
        ThresholdText.ToolTip=rules.Details;
    }
    private void Choose(object sender,RoutedEventArgs e)
    {
        var pick=new OpenFileDialog{Title="选择要检查的视频",Filter="视频文件|"+MediaTools.Types,
            Multiselect=false,CheckFileExists=true,AddToRecent=false};
        if(pick.ShowDialog(this)==true) OpenFiles([pick.FileName]);
    }
    public void OpenFiles(string[] files)
    {
        if(files.Length!=1) { Message("请每次拖入一个视频文件。"); return; }
        if(!ConfirmLeave()) return;
        try { _=LoadVideo(Path.GetFullPath(files[0])); }
        catch(Exception ex) { Message(ex.Message); }
    }
    private bool ConfirmLeave()
    {
        if(!dirty) return true;
        var answer=MessageBox.Show(this,"复核标记还没有保存。要先导出报告吗？\n选择“否”会丢弃本次未保存的标记。",
            "片检",MessageBoxButton.YesNoCancel,MessageBoxImage.Question,MessageBoxResult.Cancel);
        return answer==MessageBoxResult.No || (answer==MessageBoxResult.Yes && Save());
    }
    private void DragOverFile(object sender,DragEventArgs e)
    {
        var ok=RulesSheet.Visibility!=Visibility.Visible&&e.Data.GetDataPresent(DataFormats.FileDrop);
        e.Effects=ok?DragDropEffects.Copy:DragDropEffects.None;
        DragMask.Visibility=ShowIf(ok);
        e.Handled=true;
    }
    private void LeaveFile(object sender,DragEventArgs e) => DragMask.Visibility=Visibility.Collapsed;
    private void DropFile(object sender,DragEventArgs e)
    {
        DragMask.Visibility=Visibility.Collapsed;
        e.Handled=true;
        if(RulesSheet.Visibility!=Visibility.Visible && e.Data.GetData(DataFormats.FileDrop) is string[] files) OpenFiles(files);
    }
    private void OnClosing(object? sender,CancelEventArgs e)
    {
        if(!ConfirmLeave()) { e.Cancel=true;return; }
        closing=true;
        StopAll();
    }
    private void StopAll()
    {
        scan?.Cancel();pictureJob?.Cancel();player?.Cancel();
        scan=pictureJob=player=null;
    }
    private void Message(string message, bool retry=false, object? hint=null, bool success=false)
    {
        BannerMessage.Text=message;
        BannerMessage.ToolTip=hint??message;
        Banner.Background=new SolidColorBrush(success?Color.FromRgb(25,62,54):Color.FromRgb(65,53,42));
        BannerMessage.Foreground=success ? Mint:new SolidColorBrush(Color.FromRgb(255,212,155));
        RetryButton.Visibility=ShowIf(retry);
        Banner.Visibility=Visibility.Visible;
    }
    private void Dismiss(object sender,RoutedEventArgs e)=>Banner.Visibility=Visibility.Collapsed;
    private void Cancel(object sender,RoutedEventArgs e) =>scan?.Cancel();
    private void Retry(object sender,RoutedEventArgs e)
    {
        if(lastFile!=null && ConfirmLeave()) _=LoadVideo(lastFile);
    }
    private void InitScan(string path)
    {
        StopAll();
        lastFile=path;
        dirty=false;
        inspection=null; track=null; position=0; filter=-1;
        Title="片检   ·   "+Path.GetFileName(path);
        Welcome.Visibility=Banner.Visibility=RerunButton.Visibility=Notice.Visibility=Visibility.Collapsed;
        Workspace.Visibility=Progress.Visibility=CancelButton.Visibility=Visibility.Visible;
        SettingsButton.IsEnabled=ExportButton.IsEnabled=Controls.IsEnabled=Filters.IsEnabled=false;
        Progress.IsIndeterminate=true; Progress.Value=0;
        FileTitle.Text=Path.GetFileName(path); FileTitle.ToolTip=path;
        FileInfo.Text=CountLabel.Text=FrameNumber.Text="";
        Status.Text="读取参数…";
        Status.ToolTip=null;
        FpsTitle.Text="帧率"; TrackTitle.Text="音轨";
        VideoDetail.ToolTip=AudioDetail.ToolTip=null;
        Resolution.Text=Aspect.Text=Rotation.Text=Fps.Text=Audio.Text=Duration.Text="—";
        Candidates.ItemsSource=null;
        AllTab.IsChecked=true;
        AllTab.Content="全部";BlackTab.Content="黑帧";FreezeTab.Content="静帧";SilenceTab.Content="静音";
        EmptyItems.Visibility=Visibility.Visible;EmptyTitle.Text="正在检查片段…";
        EmptyDescription.Text="逐帧检查画面，同时分析各条音轨";
        SelectPrompt.Text="检查完成后可点击时间点预览";
        Position.Text="00:00.000";Total.Text="";
        AudioCycle.Visibility=Visibility.Collapsed;
        PlayLabel.Text="回放片段";
        Bar.Set(null);
        Picture.Source=null; PictureHint.Text="正在读取画面…"; PictureHint.Visibility=Visibility.Visible;
    }
    private void Metadata(Movie m)
    {
        FileInfo.Text=m.Codec+"  ·  "+Fmt.Size(m.Size);
        Resolution.Text=m.Dimensions;Aspect.Text=m.Shape;Rotation.Text=m.Angle;
        Fps.Text=m.Rate;
        Fps.ToolTip=m.NominalFps>0 ? "平均或标称 "+m.Rate+" · 参考值 "+Fmt.Num(m.NominalFps)+" fps" : m.Rate;
        Duration.Text=m.Duration>0?Fmt.Time(m.Duration):"读取中";
        Total.Text=" / "+Duration.Text;
        VideoDetail.ToolTip=m.DisplayDetails;
        Aspect.ToolTip=m.DisplayDetails;
        Rotation.ToolTip=m.DisplayDetails;
        TrackTitle.Text=m.Audio.Count==0?"音轨":$"音轨 · {m.Audio.Count} 条";
        Audio.Text=m.MainTrack?.Summary??"无音轨";
        AudioDetail.ToolTip=m.AudioDetails;
        track=m.MainTrack; SetTrack();
    }
    private async Task LoadVideo(string path)
    {
        InitScan(path);
        using var job=scan=new CancellationTokenSource();
        try
        {
            var m=await MediaTools.Probe(path,job.Token);
            if(scan!=job)return;
            job.Token.ThrowIfCancellationRequested();
            Metadata(m);
            _=LoadPicture(m,m.VideoStart,0);
            Progress.IsIndeterminate=m.Duration<=0;
            Status.Text="正在检查…";
            var meter=new Progress<double>(percent=>{
                if(scan!=job || inspection!=null)return;
                Progress.Value=percent;
                if(m.Duration>0)Status.Text=$"正在检查  {percent:0}%";
            });
            var r=await MediaTools.Inspect(m,rules,meter,job.Token);
            if(scan!=job)return;
            job.Token.ThrowIfCancellationRequested();
            inspection=r;
            Metadata(m);
            FpsTitle.Text="帧率 · "+(r.Variable?"有变化":"平均值");
            Fps.Text=r.Variable?r.ActualRate:m.Rate;
            Fps.ToolTip=$"{r.FrameMode} · 共 {r.Frames.Count} 帧。按画面时长计算 {r.ActualRate}，视频流参数 {m.Rate}。";
            var notices=string.Join("   ",r.Notes());
            Notice.Text=notices; Notice.ToolTip=string.Join("\n",r.Notes());Notice.Visibility=ShowIf(notices.Length>0);
            Progress.Visibility=CancelButton.Visibility=Visibility.Collapsed;
            RerunButton.Visibility=Visibility.Visible;
            Status.Text="检查完成";Status.ToolTip="FFmpeg "+r.Version+"  ·  "+r.Created.ToString("HH:mm:ss");
            ExportButton.IsEnabled=Controls.IsEnabled=Filters.IsEnabled=true;
            AllTab.Content="全部 "+r.Items.Count;
            BlackTab.Content="黑帧 "+r.Items.Count(i=>i.Type==Kind.Black);
            FreezeTab.Content="静帧 "+r.Items.Count(i=>i.Type==Kind.Freeze);
            SilenceTab.Content="静音 "+r.Items.Count(i=>i.Type==Kind.Silence);
            ListItems();
            position=r.Frames[0];
            ShowTime();
            if(Picture.Source==null && pictureJob==null) _=LoadPicture(m,position,0);
        }
        catch(Exception ex)
        {
            if(scan!=job || closing) return;
            pictureJob?.Cancel();
            Picture.Source=null;
            inspection=null;
            Workspace.Visibility=Visibility.Collapsed;
            Welcome.Visibility=Visibility.Visible;
            ExportButton.IsEnabled=false;
            Title="片检   ·   短视频交付检查";
            Message(job.IsCancellationRequested ? "本次检查已取消，未生成报告。" : ex.Message,true,ex.Data["诊断"]);
        }
        finally
        {
            if(scan==job) { scan=null;SettingsButton.IsEnabled=true; }
        }
    }
    private async Task LoadPicture(Movie m,double at,int wait)
    {
        pictureJob?.Cancel();
        using var job=pictureJob=new CancellationTokenSource();
        Picture.Source=null; PictureHint.Visibility=Visibility.Visible;PictureHint.Text="正在提取画面…";
        try
        {
            if(wait>0) await Task.Delay(wait,job.Token);
            var data=await MediaTools.Still(m,at,job.Token);
            if(pictureJob!=job||job.IsCancellationRequested) return;
            using var ms=new MemoryStream(data);
            var img=new BitmapImage();
            img.BeginInit(); img.CacheOption=BitmapCacheOption.OnLoad; img.StreamSource=ms;
            img.EndInit(); img.Freeze();
            Picture.Source=img;PictureHint.Visibility=Visibility.Collapsed;
        }
        catch(Exception ex)
        {
            if(pictureJob==job && !job.IsCancellationRequested)
            {
                PictureHint.Text=ex.Message;PictureHint.ToolTip=ex.Data["诊断"];
            }
        }
        finally { if(pictureJob==job) pictureJob=null; }
    }
    private void ShowTime()
    {
        if(inspection is not { } r) return;
        Bar.Set(r,position);
        Position.Text=Fmt.Time(position);
        FrameNumber.Text=position<r.Frames[0] || position>=r.End ? "此处无画面" :
            $"第 {r.FrameIndex(position)+1:N0} 帧  /  {r.Frames.Count:N0}";
    }
    private void Jump(double at,int wait=0)
    {
        if(inspection is not { } r) return;
        position=Math.Clamp(at,0,r.Movie.Duration);
        if(position>=r.End && r.Movie.Duration-r.End<.05) position=r.Frames[^1];
        ShowTime();
        if(position<r.Frames[0]-.0001 || position>=r.End)
        {
            pictureJob?.Cancel(); Picture.Source=null;PictureHint.Text="此处没有视频帧，可回放音频。";PictureHint.Visibility=Visibility.Visible;
            return;
        }
        _=LoadPicture(r.Movie,r.Frames[r.FrameIndex(position)],wait);
    }
    private void Step(int delta)
    {
        if(inspection is not { } r)return;
        int index=position>=r.End?r.Frames.Count:position<r.Frames[0]?-1:r.FrameIndex(position);
        Jump(r.Frames[Math.Clamp(index+delta,0,r.Frames.Count-1)],15);
    }
    private void Previous(object sender,RoutedEventArgs e)=>Step(-1);
    private void Next(object sender,RoutedEventArgs e)=>Step(1);
    private async void Play(object sender,RoutedEventArgs e)
    {
        if(inspection is not { } r) return;
        if(player!=null) {player.Cancel();return;}
        using var job=player=new CancellationTokenSource();
        PlayLabel.Text="停止回放";
        try { await MediaTools.Play(r.Movie,position,track,job.Token); }
        catch(Exception ex){ if(!job.IsCancellationRequested)Message(ex.Message,false,ex.Data["诊断"]); }
        finally { if(player==job){player=null;PlayLabel.Text="回放片段";} }
    }
    private void SetTrack()
    {
        AudioCycle.Content=$"音轨 {track?.Number}  ⇄";
        AudioCycle.ToolTip=track?.Info+"\n点击切换回放音轨";
        AudioCycle.Visibility=ShowIf(inspection?.Movie.Audio.Count>1);
    }
    private void NextTrack(object sender,RoutedEventArgs e)
    {
        if(inspection is not { } r || track==null)return;
        player?.Cancel();
        track=r.Movie.Audio[track.Number%r.Movie.Audio.Count];
        SetTrack();
    }

    private void Filter(object sender,RoutedEventArgs e)
    {
        filter=int.Parse((string)((RadioButton)sender).Tag);
        ListItems();
    }
    private void ListItems()
    {
        if(inspection is not { } r) return;
        var items=r.Items.Where(x=>filter<0 || (int)x.Type==filter).ToList();
        Candidates.ItemsSource=items;
        EmptyItems.Visibility=ShowIf(items.Count==0);
        EmptyTitle.Text=filter==(int)Kind.Silence && r.Movie.Audio.Count==0 ? "无音轨，已跳过静音检查":
            filter<0?"未检出候选片段":"此类没有候选片段";
        EmptyDescription.Text="仅按当前标准筛查，交付前请再完整观看。";
        SelectPrompt.Text=items.Count==0 ? "可调整检查标准后重新检查" : "点击候选时间，查看画面并标记复核结果";
        UpdateReview();
    }
    private void Locate(Issue issue)
    {
        if(inspection==null) return;
        player?.Cancel();
        if(issue.Audio!=0)
        {
            track=inspection.Movie.Audio[issue.Audio-1];
            SetTrack();
        }
        Jump(issue.Start);
        UpdateReview();
    }
    private void Selected(object sender,SelectionChangedEventArgs e)
    {
        if(Candidates.SelectedItem is Issue issue) Locate(issue);
        else UpdateReview();
    }
    private void RepeatJump(object sender,MouseButtonEventArgs e)
    {
        if(e.OriginalSource is DependencyObject node && ItemsControl.ContainerFromElement(Candidates,node) is ListBoxItem row &&
            row.IsSelected && row.DataContext is Issue issue) Locate(issue);
    }
    private void UpdateReview()
    {
        var issue=Candidates.SelectedItem as Issue;
        Review.Visibility=ShowIf(issue!=null);SelectPrompt.Visibility=ShowIf(issue==null);
        if(inspection!=null)
        {
            var n=inspection.Items.Count(i=>i.VerdictIndex==0);
            CountLabel.Text=$"待复核 {n}  /  共 {inspection.Items.Count} 处";
        }
        if(issue==null)return;
        foreach(var button in new[]{ReviewPending,ReviewFix,ReviewKeep})
        {
            bool selected=button.Tag.ToString()==issue.VerdictIndex.ToString();
            button.Foreground=selected?Mint:(Brush)FindResource("Ink");
            button.BorderBrush=selected?Mint:(Brush)FindResource("Line");
        }
    }
    private void SetVerdict(object sender,RoutedEventArgs e)
    {
        if(Candidates.SelectedItem is not Issue issue)return;
        int value=int.Parse((string)((Button)sender).Tag);
        if(value==issue.VerdictIndex)return;
        issue.VerdictIndex=value;
        dirty=true; UpdateReview();
        Status.Text="标记未导出";
        Banner.Visibility=Visibility.Collapsed;
    }
    private void Settings(object sender,RoutedEventArgs e)
    {
        if(scan!=null) return;
        FillRules(rules);
        ApplyButton.Content=inspection==null?"应用":"应用并重检";
        RulesSheet.Visibility=Visibility.Visible;
        Desk.IsEnabled=false;
        BlackInput.Focus(); BlackInput.SelectAll();
    }
    private void FillRules(Rules values)
    {
        BlackInput.Text=Fmt.Num(values.Black);
        FreezeInput.Text=Fmt.Num(values.Freeze);
        SilenceInput.Text=Fmt.Num(values.Silence);
        RulesError.Text="候选可能来自转场、定格或刻意留白，请结合画面和声音复核。";
    }
    private void Single(object sender,RoutedEventArgs e) { BlackInput.Text="0"; BlackInput.Focus();BlackInput.SelectAll(); }
    private void ResetRules(object sender,RoutedEventArgs e)=>FillRules(new());
    private void CloseRules(object sender,RoutedEventArgs e)
    {
        Desk.IsEnabled=true;
        RulesSheet.Visibility=Visibility.Collapsed;
        SettingsButton.Focus();
    }
    private void ApplyRules(object sender,RoutedEventArgs e)
    {
        double Read(TextBox box)=>Math.Round(Fmt.Parse(box.Text.Trim().Replace(',','.'),-1),3);
        var values=new Rules(Read(BlackInput),Read(FreezeInput),Read(SilenceInput));
        if(values.Black is <0 or >60 || values.Freeze is <.2 or >600 || values.Silence is <.1 or >600)
        {
            RulesError.Text="黑帧请输入 0–60，静帧 0.2–600，静音 0.1–600。";
            return;
        }
        var changed=values!=rules;
        if(changed&&!ConfirmLeave())return;
        rules=values;
        ThresholdText.Text=rules.Summary;
        ThresholdText.ToolTip=rules.Details;
        CloseRules(sender,e);
        if(changed && inspection is { } r) _=LoadVideo(r.Movie.FileName);
    }
    private void Export(object sender,RoutedEventArgs e)=>Save();
    private bool Save()
    {
        if(inspection is not { } r) return false;
        try
        {
            var target=Path.GetDirectoryName(r.Movie.FileName);
            var pick=new SaveFileDialog{ Title="导出中文质检报告", Filter="网页报告 (*.html)|*.html|纯文本报告 (*.txt)|*.txt",
                FileName=Path.GetFileNameWithoutExtension(r.Movie.Name)+"_质检报告",OverwritePrompt=true,
                InitialDirectory=target??AppContext.BaseDirectory,
                AddToRecent=false,AddExtension=true,CheckPathExists=true};
            if(pick.ShowDialog(this)!=true)return false;
            SaveAs(pick.FileName);
            return true;
        }
        catch(Exception ex)
        {
            Message("未能导出报告。"+ex.Message);
            return false;
        }
    }
    private void SaveAs(string path)
    {
        if(inspection is not { } r)return;
        Report.Write(r,path);
        dirty=false;
        Status.Text="已导出";
        Message("已保存至 "+path,false,null,true);
    }
    private void KeyPressed(object sender,KeyEventArgs e)
    {
        if(RulesSheet.Visibility==Visibility.Visible)
        {
            if(e.Key==Key.Escape){CloseRules(this,e);e.Handled=true;}
            else if(e.Key==Key.Enter){ApplyRules(this,e);e.Handled=true;}
            return;
        }
        if(Keyboard.Modifiers==ModifierKeys.Control)
        {
            if(e.Key==Key.O){Choose(this,e);e.Handled=true;}
            else if(e.Key==Key.S && inspection!=null){Save();e.Handled=true;}
            return;
        }
        switch(e.Key)
        {
            case Key.Escape when player!=null: player.Cancel();break;
            case Key.Escape when scan!=null: scan.Cancel();break;
            case Key.Space when inspection!=null: if(!e.IsRepeat)Play(this,e);break;
            case Key.Left when inspection!=null: Step(-1);break;
            case Key.Right when inspection!=null: Step(1);break;
            default:return;
        }
        e.Handled=true;
    }
}
