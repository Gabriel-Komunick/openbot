param([int]$ApplicationPid, [string]$Invitation, [string]$Origin)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$scope = [System.Windows.Automation.TreeScope]
$el = [System.Windows.Automation.AutomationElement]
$conditions = [System.Windows.Automation.PropertyCondition]
$pidMatch = $conditions::new($el::ProcessIdProperty, $ApplicationPid)
$classMatch = $conditions::new($el::ClassNameProperty, '#32770')
$ownDialog = [System.Windows.Automation.AndCondition]::new($pidMatch, $classMatch)
$all = [System.Windows.Automation.Condition]::TrueCondition

function Find-DialogControl([scriptblock]$Select) {
  $end = (Get-Date).AddSeconds(25)
  do {
    foreach ($dialog in $el::RootElement.FindAll($scope::Children, $ownDialog)) {
      try {
        $controls = $dialog.FindAll($scope::Descendants, $all)
        $match = & $Select $controls
        if ($match) { return $match }
      } catch [System.Windows.Automation.ElementNotAvailableException] { }
    }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $end)
  throw 'The expected dialog control did not appear in the test application.'
}

$filename = Find-DialogControl {
  param($controls)
  $controls | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and ($_.Current.AutomationId -eq '1148' -or $_.Current.Name -like 'File name*') } | Select-Object -First 1
}
$filename.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Invitation)
$open = Find-DialogControl {
  param($controls)
  $controls | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.AutomationId -eq '1' } | Select-Object -First 1
}
$open.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
$continue = Find-DialogControl {
  param($controls)
  if ($controls | Where-Object { $_.Current.Name -like "*$Origin*" }) {
    $controls | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.Name -eq 'Continue' } | Select-Object -First 1
  }
}
$continue.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
