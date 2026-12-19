using System.Windows;
using System.Windows.Input;
using System.Windows.Media;

namespace FrameCheck;

public sealed class Timeline: FrameworkElement
{
    public event Action<double>? Seek;
    private Inspection? result;
    private double position;
    private static SolidColorBrush Brush(string hex)
    {
        var b=(SolidColorBrush)new BrushConverter().ConvertFromString(hex)!;
        b.Freeze();
        return b;
    }
    private static readonly Brush Rail=Brush("#344150"), Mint=Brush("#65E8BC");
    private static readonly Brush[] Colors=[Brush("#FFB66C"),Brush("#B59BFF"),Brush("#6CCBFF")];
    public void Set(Inspection? r,double point=0) { result=r;position=point;InvalidateVisual(); }
    protected override void OnRender(DrawingContext dc)
    {
        dc.DrawRectangle(Brushes.Transparent,null,new Rect(0,0,ActualWidth,ActualHeight));
        double width=Math.Max(1,ActualWidth-10);
        for(int i=0;i<3;i++) dc.DrawRoundedRectangle(Rail,null,new Rect(5,9+7*i,width,5),2,2);
        if(result==null) return;
        double X(double t)=>5+width*Math.Clamp(t/result.Movie.Duration,0,1);
        foreach(var item in result.Items)
        {
            int k=(int)item.Type;
            double x=X(item.Start);
            dc.DrawRoundedRectangle(Colors[k],null,new Rect(x,9+7*k,Math.Max(3,X(item.End)-x),5),1.5,1.5);
        }
        var x0=X(position);
        dc.DrawRoundedRectangle(Mint,null,new Rect(x0-1,5,2,27),1,1);
        dc.DrawEllipse(Mint,null,new Point(x0,5),4,4);
    }
    void Go(MouseEventArgs e)
    {
        if(result!=null) Seek?.Invoke(result.Movie.Duration*Math.Clamp((e.GetPosition(this).X-5)/Math.Max(1,ActualWidth-10),0,1));
    }
    protected override void OnMouseLeftButtonDown(MouseButtonEventArgs e) { CaptureMouse();Go(e); }
    protected override void OnMouseMove(MouseEventArgs e) { if(IsMouseCaptured) Go(e); }
    protected override void OnMouseLeftButtonUp(MouseButtonEventArgs e) { if(IsMouseCaptured){ ReleaseMouseCapture(); Go(e); } }
}
