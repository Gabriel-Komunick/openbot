param([int]$ApplicationPid, [string]$Invitation, [string]$Origin)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class ClientTestWindows {
    public delegate bool Visit(IntPtr handle, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit callback, IntPtr data);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr handle, out int pid);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr handle, uint flag);
    public static IntPtr[] Find(int pid) {
        var handles = new List<IntPtr>();
        EnumWindows((h, _) => {
            for (var win = h; win != IntPtr.Zero; win = GetWindow(win, 4)) {
                int owner;
                GetWindowThreadProcessId(win, out owner);
                if (owner == pid) { handles.Add(h); break; }
            }
            return true;
        }, IntPtr.Zero);
        return handles.ToArray();
    }
}
'@
$scope = [System.Windows.Automation.TreeScope]
$el = [System.Windows.Automation.AutomationElement]
$all = [System.Windows.Automation.Condition]::TrueCondition

function Find-DialogControl([string]$Label, [scriptblock]$Select) {
  $end = (Get-Date).AddSeconds(25)
  $seen = [System.Collections.Generic.HashSet[string]]::new()
  do {
    foreach ($handle in [ClientTestWindows]::Find($ApplicationPid)) {
      try {
        $dialog = $el::FromHandle($handle)
        [void]$seen.Add("$($dialog.Current.ClassName) / $($dialog.Current.Name)")
        if ($dialog.Current.ClassName -ne '#32770') { continue }
        $controls = $dialog.FindAll($scope::Descendants, $all)
        foreach ($item in $controls) {
          if ($item.Current.ControlType.ProgrammaticName -match 'Edit|Button|Text') {
            [void]$seen.Add("$($item.Current.AutomationId) / $($item.Current.Name) / $($item.Current.ControlType.ProgrammaticName)")
          }
        }
        $match = & $Select $controls
        if ($match) { Write-Host "Found $Label"; return $match }
      } catch [System.Windows.Automation.ElementNotAvailableException] { }
        catch [System.ArgumentException] { }
    }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $end)
  throw "Could not find $Label. Application windows and dialog controls: $($seen -join ' | ')"
}

$filename = Find-DialogControl 'file name' {
  param($controls)
  $controls | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and ($_.Current.AutomationId -eq '1148' -or $_.Current.Name -like 'File name*') } | Select-Object -First 1
}
$filename.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Invitation)
$open = Find-DialogControl 'open file' {
  param($controls)
  $controls | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.AutomationId -eq '1' } | Select-Object -First 1
}
$open.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
$continue = Find-DialogControl 'confirm server' {
  param($controls)
  if ($controls | Where-Object { $_.Current.Name -like "*$Origin*" }) {
    $controls | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.Name -eq 'Continue' } | Select-Object -First 1
  }
}
$continue.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
