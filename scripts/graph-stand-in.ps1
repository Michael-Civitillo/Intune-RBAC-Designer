# Runs a script made by the app without a tenant. Used by powershell-test.js.
#
# Provides the three commands the script takes from Microsoft.Graph.Authentication, pointed at a
# local web server, and answers its questions from a file. With GRAPH_MODULES set to the folder a
# copy of the real module was saved to, requests go through that module instead.
param([string]$Script, [string]$Base, [string]$Answers)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$queue = New-Object Collections.Queue
foreach ($answer in (Get-Content -Path $Answers -Raw -Encoding UTF8 | ConvertFrom-Json)) { $queue.Enqueue($answer) }
function Read-Host($Prompt) {
    if (-not $queue.Count) { throw "The script asked something the test has no answer for: $Prompt" }
    $answer = $queue.Dequeue()
    Write-Host "${Prompt}: $answer"
    $answer
}
function Start-Sleep { }
function Get-MgContext { [pscustomobject]@{ Account = 'admin@example.com'; TenantId = 'test-tenant' } }

if ($env:GRAPH_MODULES) {
    $env:PSModulePath = $env:GRAPH_MODULES + [IO.Path]::PathSeparator + $env:PSModulePath
    Import-Module Microsoft.Graph.Authentication
    $part = { param($Text) [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Text)).TrimEnd('=') }
    $token = "$(& $part '{"alg":"none"}').$(& $part '{"scp":"DeviceManagementRBAC.ReadWrite.All","exp":4102444800}').x"
    $name = "Mock$PID"
    Add-MgEnvironment -Name $name -GraphEndpoint $Base.TrimEnd('/') -AzureADEndpoint $Base.TrimEnd('/') | Out-Null
    Microsoft.Graph.Authentication\Connect-MgGraph -AccessToken (ConvertTo-SecureString $token -AsPlainText -Force) -Environment $name -NoWelcome
    function Connect-MgGraph([string[]]$Scopes) { }
} else {
    Add-Type -AssemblyName System.Net.Http
    $client = New-Object Net.Http.HttpClient
    $granted = @{ Scopes = @() }
    function Connect-MgGraph([string[]]$Scopes) { $granted.Scopes = $Scopes }

    # Takes the parameters the real command documents, and behaves as it does with them
    function Invoke-MgGraphRequest {
        [CmdletBinding()]
        param(
            [string]$Method = 'GET', [Parameter(Mandatory)][uri]$Uri, $Body, [Collections.IDictionary]$Headers, [string]$ContentType,
            [string]$OutputType = 'HashTable', [switch]$SkipHttpErrorCheck, [string]$StatusCodeVariable, [string]$ResponseHeadersVariable
        )
        if (-not $Uri.IsAbsoluteUri) { $Uri = New-Object Uri ([uri]$Base), $Uri }
        $request = New-Object Net.Http.HttpRequestMessage (New-Object Net.Http.HttpMethod $Method), $Uri
        if ($Body) { $request.Content = New-Object Net.Http.StringContent ([string]$Body), ([Text.Encoding]::UTF8), $ContentType }
        # Not something Graph is told this way: it lets the stand-in refuse what these don't cover
        [void]$request.Headers.TryAddWithoutValidation('x-granted-scopes', ($granted.Scopes -join ' '))
        if ($Headers) { foreach ($key in $Headers.Keys) { [void]$request.Headers.TryAddWithoutValidation($key, [string]$Headers[$key]) } }
        $response = $client.SendAsync($request).GetAwaiter().GetResult()
        $text = [Text.Encoding]::UTF8.GetString($response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
        if ($StatusCodeVariable) { Set-Variable -Name $StatusCodeVariable -Value ([int]$response.StatusCode) -Scope 1 }
        if ($ResponseHeadersVariable) {
            $found = New-Object 'Collections.Generic.Dictionary[string,Collections.Generic.IEnumerable[string]]'
            foreach ($header in $response.Headers) { $found[$header.Key] = $header.Value }
            Set-Variable -Name $ResponseHeadersVariable -Value $found -Scope 1
        }
        if (-not $response.IsSuccessStatusCode -and -not $SkipHttpErrorCheck) { throw "Response status code does not indicate success: $([int]$response.StatusCode)" }
        if (-not $text) { return }
        if ($OutputType -eq 'Json') { return $text }
        if ($OutputType -ne 'PSObject') { throw "This stand-in has no output type $OutputType" }
        $text | ConvertFrom-Json
    }
}

& $Script
if ($queue.Count) { Write-Host "Unused answers: $($queue.ToArray() -join ' | ')" }
