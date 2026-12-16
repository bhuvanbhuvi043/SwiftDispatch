using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("SwiftDispatch")]
[assembly: AssemblyProduct("SwiftDispatch")]
[assembly: AssemblyVersion("2.1.0.0")]

namespace SwiftDispatch {
  internal static class Program {
    [STAThread]
    public static int Main(string[] args) {
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      try {
        string runtime = CoreWebView2Environment.GetAvailableBrowserVersionString();
        if (String.IsNullOrWhiteSpace(runtime)) throw new Exception("Install Microsoft Edge WebView2 Runtime to continue.");
        if (args.Length==1 && args[0]=="--check") return 0;
        string key;
        using(var sha=SHA256.Create()) key=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(AppDomain.CurrentDomain.BaseDirectory.ToLowerInvariant() + "|" + Environment.UserName))).Replace("-","").Substring(0,20);
        bool first;
        using (var single=new Mutex(true,@"Local\SwiftDispatch."+key,out first))
        using (var show=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\SwiftDispatch.Show."+key)) {
          if (!first) { show.Set(); return 0; }
          try { using (var app=new MainWindow(key,show)) Application.Run(app); }
          finally { single.ReleaseMutex(); }
        }
        return 0;
      } catch(Exception ex) {
        if (args.Length==1 && args[0]=="--check") return 1;
        MessageBox.Show("SwiftDispatch could not start. Check Microsoft Edge WebView2 Runtime and reopen the application.\n\n"+ex.Message,"SwiftDispatch",MessageBoxButtons.OK,MessageBoxIcon.Warning);
        return 1;
      }
    }
  }

  internal sealed class MainWindow:Form {
    const string Official="https://web.whatsapp.com/";
    readonly string profiles;
    readonly string root=Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)).FullName;
    readonly Color green=Color.FromArgb(9,55,51);
    readonly Color light=Color.FromArgb(204,232,223);
    readonly Panel header=new Panel(), body=new Panel();
    readonly Button whatsapp=new Button(), workspace=new Button(), reload=new Button();
    readonly Label location=new Label(), brand=new Label();
    readonly PictureBox mark=new PictureBox();
    readonly Panel[] panes=new Panel[2];
    readonly Label[] messages=new Label[2];
    readonly Button[] retries=new Button[2];
    readonly WebView2[] views=new WebView2[2];
    readonly bool[] initializing=new bool[2];
    readonly System.Windows.Forms.Timer wake=new System.Windows.Forms.Timer();
    Process worker;
    Uri local;
    int active=-1;
    bool closing;
    int Unit(int n) { return (int)Math.Round(n*DeviceDpi/96.0); }
    public MainWindow(string key,EventWaitHandle show) {
      Text="SwiftDispatch";
      Font=new Font("Segoe UI",10);
      profiles=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SwiftDispatch","WebView2",key);
      StartPosition=FormStartPosition.CenterScreen;
      MinimumSize=new Size(Math.Min(Screen.PrimaryScreen.WorkingArea.Width,Unit(760)),Math.Min(Screen.PrimaryScreen.WorkingArea.Height,Unit(540)));
      Size=new Size(Math.Min(1420,Screen.PrimaryScreen.WorkingArea.Width),Math.Min(920,Screen.PrimaryScreen.WorkingArea.Height));
      WindowState=FormWindowState.Maximized;
      Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
      BackColor=Color.FromArgb(248,250,249);
      header.BackColor=green;
      header.Dock=DockStyle.Top;
      body.Dock=DockStyle.Fill;
      Controls.Add(body);Controls.Add(header);
      mark.Paint+=(s,e)=>{
        var g=e.Graphics;
        g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        g.ScaleTransform(mark.ClientSize.Width/40f,mark.ClientSize.Height/40f);
        using(var mint=new SolidBrush(Color.FromArgb(83,230,176)))
        using(var dark=new SolidBrush(green)){
          g.FillEllipse(mint,0,0,39,39);
          g.FillPolygon(dark,new PointF[]{new PointF(7,18),new PointF(31,8),new PointF(23,32),new PointF(18,23),new PointF(27,13),new PointF(15,21)});
        }
      };
      brand.Text="SwiftDispatch";brand.Font=new Font("Segoe UI",12,FontStyle.Bold);
      brand.ForeColor=Color.White;brand.TextAlign=ContentAlignment.MiddleLeft;
      header.Controls.Add(mark);header.Controls.Add(brand);
      foreach(Button b in new[]{whatsapp,workspace,reload}) {
        b.FlatStyle=FlatStyle.Flat;b.FlatAppearance.BorderSize=0;
        b.Cursor=Cursors.Hand;b.Font=new Font("Segoe UI Semibold",10);
        b.BackColor=green;b.ForeColor=light;
        b.FlatAppearance.MouseOverBackColor=Color.FromArgb(20,84,74);
        b.FlatAppearance.MouseDownBackColor=Color.FromArgb(16,97,77);
        header.Controls.Add(b);
      }
      whatsapp.Text="WhatsApp Web";workspace.Text="Workspace";reload.Text="Refresh";
      whatsapp.Click+=(s,e)=>SelectView(0);workspace.Click+=(s,e)=>SelectView(1);
      reload.Click+=(s,e)=>ReloadView();
      location.ForeColor=light;location.Font=new Font("Segoe UI",9);
      location.TextAlign=ContentAlignment.MiddleRight;
      header.Controls.Add(location);
      for(int i=0;i<2;i++){
        int tab=i;
        var pane=panes[i]=new Panel{Dock=DockStyle.Fill,Visible=false};
        body.Controls.Add(pane);
        var text=messages[i]=new Label{ForeColor=green,TextAlign=ContentAlignment.MiddleCenter,Font=new Font("Segoe UI",12),AutoEllipsis=true};
        var retry=retries[i]=new Button{Visible=false,Text="Try again",FlatStyle=FlatStyle.Flat,Cursor=Cursors.Hand,ForeColor=green};
        retry.Click+=(s,e)=>ReloadView();
        pane.Controls.Add(text);pane.Controls.Add(retry);
        pane.Resize+=(s,e)=>{ text.SetBounds(16,Math.Max(5,pane.Height/2-Unit(80)),Math.Max(1,pane.Width-32),Unit(80));retry.SetBounds(pane.Width/2-Unit(55),pane.Height/2+Unit(12),Unit(110),Unit(36)); };
      }
      header.Resize+=(s,e)=>PositionHeader();
      Shown+=(s,e)=>{PositionHeader();SelectView(0);};
      wake.Interval=300;
      wake.Tick+=(s,e)=>{
        if(!show.WaitOne(0))return;
        if(WindowState==FormWindowState.Minimized) WindowState=FormWindowState.Normal;
        Show();BringToFront();Activate();SelectView(0);
      };
      wake.Start();
      FormClosed+=(s,e)=>{
        closing=true;wake.Stop();wake.Dispose();
        foreach(var view in views) if(view!=null)view.Dispose();
        StopWorker();
      };
    }
    void PositionHeader(){
      int h=Unit(56);
      header.Height=h;
      mark.SetBounds(Unit(18),Unit(12),Unit(32),Unit(32));
      int wordmark=TextRenderer.MeasureText(brand.Text,brand.Font,new Size(Int32.MaxValue,h),TextFormatFlags.SingleLine).Width+Unit(10);
      brand.SetBounds(Unit(59),0,wordmark,h);
      whatsapp.SetBounds(brand.Right+Unit(12),0,Unit(150),h);
      workspace.SetBounds(whatsapp.Right,0,Unit(127),h);
      reload.SetBounds(header.Width-Unit(94),0,Unit(89),h);
      int infoLeft=workspace.Right+Unit(10);
      location.SetBounds(infoLeft,0,Math.Max(0,reload.Left-infoLeft-Unit(20)),h);
      location.Visible=location.Width>TextRenderer.MeasureText(location.Text,location.Font).Width+Unit(8);
    }
    void SelectView(int tab) {
      active=tab;
      for(int i=0;i<2;i++) {
        var button=i==0?whatsapp:workspace;
        button.BackColor=i==tab?Color.FromArgb(19,93,78):green;
        button.ForeColor=i==tab?Color.FromArgb(156,255,215):light;
        panes[i].Visible=i==tab;
      }
      panes[tab].BringToFront();
      location.Text=tab==0?"web.whatsapp.com   ·   Private session":"Local workspace";
      PositionHeader();
      Text=tab==0?"SwiftDispatch  |  WhatsApp Web":"SwiftDispatch  |  Workspace";
      if(views[tab]==null&&!initializing[tab])InitializeView(tab);
      else if(views[tab]!=null)views[tab].Focus();
    }
    void ReloadView(){
      int tab=active;
      if(tab<0||initializing[tab])return;
      if(tab==1&&views[tab]!=null&&views[tab].Visible&&
         MessageBox.Show("Refreshing can discard unsaved changes. Refresh the workspace?","SwiftDispatch",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return;
      if(views[tab]==null||!views[tab].Visible)InitializeView(tab);
      else views[tab].Reload();
    }
    void ShowMessage(int tab,string text,bool retry){
      if(closing)return;
      if(views[tab]!=null)views[tab].Visible=false;
      messages[tab].Visible=true;
      messages[tab].Text=text;
      retries[tab].Visible=retry;
    }
    bool Allowed(string url,int tab){
      Uri u;
      if(!Uri.TryCreate(url,UriKind.Absolute,out u)||u.UserInfo.Length!=0)return false;
      if(tab==0)return u.Scheme=="https"&&u.Host=="web.whatsapp.com"&&u.IsDefaultPort;
      return local!=null&&u.Scheme==local.Scheme&&u.Host==local.Host&&u.Port==local.Port;
    }
    async void InitializeView(int tab){
      if(closing||initializing[tab])return;
      initializing[tab]=true;
      try{
        ShowMessage(tab,tab==0?"Opening WhatsApp Web…":"Opening your workspace…",false);
        if(views[tab]!=null){views[tab].Dispose();views[tab]=null;}
        if(tab==1)local=await StartWorkspace();
        if(closing)return;
        var view=new WebView2();
        views[tab]=view;
        view.CreationProperties=new CoreWebView2CreationProperties{
          UserDataFolder=Path.Combine(profiles,tab==0?"WhatsApp":"Workspace"),
          IsInPrivateModeEnabled=tab==0
        };
        view.Dock=DockStyle.Fill;
        panes[tab].Controls.Add(view);view.BringToFront();
        await view.EnsureCoreWebView2Async();
        if(closing||views[tab]!=view)return;
        var web=view.CoreWebView2;
        web.Settings.AreHostObjectsAllowed=false;
        web.Settings.IsWebMessageEnabled=tab==1;
        web.Settings.IsPasswordAutosaveEnabled=false;
        web.Settings.IsGeneralAutofillEnabled=false;
        web.Settings.AreDevToolsEnabled=false;
        web.NavigationStarting+=(s,e)=>{if(!Allowed(e.Uri,tab))e.Cancel=true;};
        web.NewWindowRequested+=(s,e)=>{
          e.Handled=true;
          Uri destination;
          if(!e.IsUserInitiated||!Uri.TryCreate(e.Uri,UriKind.Absolute,out destination)||destination.Scheme!="https"||!destination.IsDefaultPort||destination.UserInfo.Length>0)return;
          if(Allowed(e.Uri,0)){SelectView(0);return;}
          if(MessageBox.Show("Open the link to "+destination.Host+" in your default browser?","Leave SwiftDispatch",MessageBoxButtons.YesNo,MessageBoxIcon.Question)==DialogResult.Yes)
            try{Process.Start(new ProcessStartInfo(destination.AbsoluteUri){UseShellExecute=true});}catch{MessageBox.Show("The browser could not open this link.");}
        };
        web.NavigationCompleted+=(s,e)=>{
          if(closing||view!=views[tab])return;
          if(e.IsSuccess){messages[tab].Visible=false;retries[tab].Visible=false;return;}
          if(!e.IsSuccess&&e.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled){
            ShowMessage(tab,tab==0?"WhatsApp Web could not load. Check your internet connection and try again.":"The workspace server is unavailable. Check that Node.js is installed and try again.",true);
          }
        };
        web.ProcessFailed+=(s,e)=>{
          if(!closing&&view==views[tab]&&(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited||e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited))
            ShowMessage(tab,"The browser view closed. Reopen it to continue.",true);
        };
        if(tab==1){
          web.WebMessageReceived+=(s,e)=>{
            if(!Allowed(e.Source,1)||!Allowed(web.Source,1))return;
            if(e.WebMessageAsJson=="\"open-whatsapp\"")SelectView(0);
          };
        }
        web.Navigate(tab==0?Official:local.AbsoluteUri);
        if(tab==active)view.Focus();
      }catch(Exception ex){
        if(!closing){
          ShowMessage(tab,tab==0?"WhatsApp Web could not open. Check the Microsoft Edge WebView2 Runtime and try again.":ex.Message,true);
          if(views[tab]!=null){views[tab].Dispose();views[tab]=null;}
        }
      }finally{initializing[tab]=false;}
    }
    void StopWorker(){
      Process current=worker;worker=null;
      if(current==null)return;
      try{if(!current.HasExited)current.StandardInput.Close();}catch{}
      current.Dispose();
    }
    async Task<Uri> StartWorkspace(){
      if(worker!=null&& !worker.HasExited && local!=null)return local;
      StopWorker();
      var start=new ProcessStartInfo("node.exe","server.ts --desktop-child"){
        WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,
        RedirectStandardError=true,RedirectStandardOutput=true,RedirectStandardInput=true
      };
      try{worker=Process.Start(start);}
      catch{throw new Exception("The optional campaign workspace requires Node.js 22.19 or newer. WhatsApp Web is available without Node.js.");}
      worker.ErrorDataReceived+=(s,e)=>{};
      worker.BeginErrorReadLine();
      var read=worker.StandardOutput.ReadLineAsync();
      if(await Task.WhenAny(read,Task.Delay(20000))!=read){
        StopWorker();throw new Exception("The workspace did not start in time. Check your installation and try again.");
      }
      string line=await read;
      const string marker="SwiftDispatch is ready at ";
      Uri target;
      if(line==null||!line.StartsWith(marker)||!Uri.TryCreate(line.Substring(marker.Length),UriKind.Absolute,out target)||
        target.Scheme!="http"||target.Host!="127.0.0.1"||target.UserInfo.Length>0||target.AbsolutePath!="/"){
        StopWorker();throw new Exception("Could not start this workspace. Check Node.js 22.19 or newer and make sure a different workspace is not using the same port.");
      }
      return target;
    }
  }
}
