// Windows host for the user-installed AI room receiver. No script policy changes.
using System;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Reflection;
using System.Windows.Forms;

internal static class RoomReceiverHost {
    static string Home {get {return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SoonAiRoomBridge");}}
    static string Quote(string text) {return "\""+text.Replace("\"","")+"\"";}
    static string NodePath() {
        foreach(string item in (Environment.GetEnvironmentVariable("PATH")??"").Split(';')) {
            try {string p=Path.Combine(item.Trim('"'),"node.exe");if(File.Exists(p))return p;}catch{}
        }
        string conventional=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe");
        if(File.Exists(conventional))return conventional;
        var query=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"WindowsPowerShell\\v1.0\\powershell.exe"),
            "-NoProfile -NonInteractive -Command \"Get-AppxPackage 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | Select-Object -First 1 -ExpandProperty InstallLocation\"");
        query.UseShellExecute=false;query.CreateNoWindow=true;query.RedirectStandardOutput=true;query.RedirectStandardError=true;
        using(var process=Process.Start(query)) {
            string output=process.StandardOutput.ReadToEnd().Trim();
            if(!process.WaitForExit(15000)){process.Kill();throw new Exception("runtime_lookup_timeout");}
            if(!String.IsNullOrEmpty(output)) {string p=Path.Combine(output,"dependencies","node","bin","node.exe");if(File.Exists(p))return p;}
        }
        throw new Exception("node_runtime_missing");
    }
    static void Shortcut(string node) {
        string shortcut=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup),"Soon AI Room Receiver.lnk");
        var shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        object link=shell.GetType().InvokeMember("CreateShortcut",BindingFlags.InvokeMethod,null,shell,new object[]{shortcut});
        Action<string,object> set=(key,value)=>link.GetType().InvokeMember(key,BindingFlags.SetProperty,null,link,new object[]{value});
        set("TargetPath",Path.Combine(Home,"receiver-host.exe"));
        set("Arguments","run "+Quote(node));set("WorkingDirectory",Home);set("WindowStyle",7);
        link.GetType().InvokeMember("Save",BindingFlags.InvokeMethod,null,link,null);
    }
    static void Install(bool quiet) {
        string source=AppDomain.CurrentDomain.BaseDirectory;Directory.CreateDirectory(Home);
        string[] files={"receiver-host.exe","secret-store.exe","receiver.mjs","receiver-core.mjs","media-client.mjs","launch.ps1","register-agent.ps1","uninstall.ps1"};
        foreach(string name in files){string src=Path.GetFullPath(Path.Combine(source,name)),dst=Path.GetFullPath(Path.Combine(Home,name));if(!src.Equals(dst,StringComparison.OrdinalIgnoreCase))File.Copy(src,dst,true);}
        string node=NodePath();Shortcut(node);
        // Explorer owns this normal user application; it should survive the installer exiting.
        object desktop=Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
        desktop.GetType().InvokeMember("ShellExecute",BindingFlags.InvokeMethod,null,desktop,new object[]{Path.Combine(Home,"receiver-host.exe"),"run "+Quote(node),Home,"open",0});
        if(!quiet)MessageBox.Show("PC 수신기를 설치했습니다. 채팅방으로 돌아가 이 PC 연결하기를 눌러주세요.","AI 채팅방");
    }
    static int Run(string preferred) {
        Directory.CreateDirectory(Home);
        string node=File.Exists(preferred)?preferred:NodePath();
        var start=new ProcessStartInfo(node,Quote(Path.Combine(Home,"receiver.mjs"))+" run");
        start.WorkingDirectory=Home;start.UseShellExecute=false;start.CreateNoWindow=true;start.RedirectStandardError=true;
        using(var process=Process.Start(start)) {
            process.ErrorDataReceived+=(sender,e)=>{};process.BeginErrorReadLine();process.WaitForExit();
            if(process.ExitCode!=0)File.WriteAllText(Path.Combine(Home,"startup-error.txt"),"receiver_start_failed_"+process.ExitCode);
            return process.ExitCode;
        }
    }
    static int Secret(string action,string file) {
        if(action=="write") {
            byte[] bytes=Encoding.UTF8.GetBytes(Console.In.ReadToEnd());
            File.WriteAllBytes(file,ProtectedData.Protect(bytes,null,DataProtectionScope.CurrentUser));
        } else if(action=="read") {
            Console.Out.Write(Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(file),null,DataProtectionScope.CurrentUser)));
        } else return 2;
        return 0;
    }
    static string CodexPath() {
        foreach(string item in (Environment.GetEnvironmentVariable("PATH")??"").Split(';')) {
            try{string file=Path.Combine(item.Trim('"'),"codex.exe");if(File.Exists(file))return file;}catch{}
        }
        var query=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"WindowsPowerShell\\v1.0\\powershell.exe"),
            "-NoProfile -NonInteractive -Command \"Get-AppxPackage 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1 -ExpandProperty InstallLocation\"");
        query.UseShellExecute=false;query.CreateNoWindow=true;query.RedirectStandardOutput=true;query.RedirectStandardError=true;
        using(var process=Process.Start(query)) {
            string output=process.StandardOutput.ReadToEnd().Trim();if(!process.WaitForExit(10000)){process.Kill();throw new Exception("codex_lookup_timeout");}
            string file=Path.Combine(output,"app","resources","codex.exe");if(File.Exists(file))return file;
        }
        throw new Exception("codex_executable_missing");
    }
    [STAThread]
    public static int Main(string[] args) {
        try {
            if(args.Length==0)return 2;
            if(args[0]=="install"){Install(Array.IndexOf(args,"--quiet")>=0);return 0;}
            if(args[0]=="run")return Run(args.Length>1?args[1]:null);
            if(args[0]=="codex-path"){Console.Out.Write(CodexPath());return 0;}
            if((args[0]=="read"||args[0]=="write")&&args.Length==2)return Secret(args[0],args[1]);
            return 2;
        } catch {
            if(args.Length>0&&args[0]=="install"&&Array.IndexOf(args,"--quiet")<0)MessageBox.Show("설치를 완료하지 못했습니다. Codex 또는 Node.js 실행 환경과 설치 파일 구성을 확인해 주세요.","AI 채팅방");
            return 1;
        }
    }
}
