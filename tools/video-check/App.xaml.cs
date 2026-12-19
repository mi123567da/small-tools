using System.Windows;
using System.Windows.Threading;
namespace FrameCheck;

public partial class App:Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        DispatcherUnhandledException+=HandleError;
        var window=new MainWindow();
        window.Show();
        if(e.Args.Length>0) window.OpenFiles(e.Args);
    }
    private static void HandleError(object sender,DispatcherUnhandledExceptionEventArgs e)
    {
        MessageBox.Show("操作未完成。\n"+e.Exception.Message,"片检",MessageBoxButton.OK,MessageBoxImage.Warning);
        e.Handled=true;
    }
}
