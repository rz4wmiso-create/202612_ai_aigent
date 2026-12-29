# 미소 이메일 자동 정리: Windows 작업 스케줄러가 매일 11:30에 실행한다.
# Claude Code를 비대화형(-p)으로 실행해 /email-summary-daily 절차를 수행하고, 문제가 있으면 알림창을 띄운다.

$ErrorActionPreference = "Continue"
$root    = "C:\PJM\ai_web"
$scripts = Join-Path $root "Ai-Agent\workspace\01_Daily_Briefing\Skill\scripts"
$outDir  = Join-Path $root "Ai-Agent\workspace\01_Daily_Briefing\Email_Analysis"
$logDir  = Join-Path $scripts "logs"
$claude  = "C:\Users\Admin\.local\bin\claude.exe"

# Claude 출력(UTF-8)이 로그에서 깨지지 않도록 콘솔 인코딩을 UTF-8로 맞춤
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

New-Item -ItemType Directory -Force -Path $logDir, $outDir | Out-Null
Set-Location $root

$stamp  = Get-Date -Format "yyyy-MM-dd_HHmm"
$log    = Join-Path $logDir "$stamp.log"
$before = Get-Date

function Show-Alert([string]$text) {
    try { msg $env:USERNAME /TIME:3600 $text } catch {}
}

function Write-ProblemReport([string]$detail) {
    $file = Join-Path $outDir ("{0}_email_problem.md" -f (Get-Date -Format "yyyy-MM-dd_HHmm"))
    if (Test-Path $file) { $file = $file -replace "\.md$", "_01.md" }
    $body = @"
# $(Get-Date -Format "yyyy-MM-dd HH:mm") 이메일 자동 정리 문제 보고

## 📌 핵심 요약 (3줄)
1. 매일 11:30 자동 실행 중 문제가 생겨 정리가 끝나지 않았습니다.
2. 원인: $detail
3. 마지막으로 읽은 시각은 바뀌지 않아, 다음 실행 때 같은 메일부터 다시 읽습니다.

## 세부 사항
- 실행 로그: ``$log``
- 확인할 일: 로그를 확인한 뒤 필요하면 Claude Code에서 ``/email-summary-daily``를 직접 실행해 주세요.
"@
    Set-Content -Path $file -Value $body -Encoding UTF8
    return $file
}

if (-not (Test-Path $claude)) {
    $f = Write-ProblemReport "Claude 실행 파일을 찾을 수 없습니다 ($claude)"
    Show-Alert "[미소] 메일 자동 정리 실패: Claude 실행 파일 없음. 보고서: $f"
    exit 1
}

# 자동 실행 때 허용하는 도구 (이 범위 밖의 작업은 자동으로 거부됨)
$allowed = @(
    "Read",
    "Edit(./Ai-Agent/workspace/01_Daily_Briefing/Email_Analysis/**)",
    "Edit(./Ai-Agent/workspace/01_Daily_Briefing/Skill/scripts/tmp/**)",
    "Bash(node Ai-Agent/workspace/01_Daily_Briefing/Skill/scripts/*)"
)

"[$(Get-Date -Format s)] 자동 실행 시작" | Out-File -FilePath $log -Encoding utf8
& $claude -p "/email-summary-daily" --allowedTools $allowed 2>&1 | ForEach-Object { "$_" } | Out-File -FilePath $log -Append -Encoding utf8
$code = $LASTEXITCODE
"[$(Get-Date -Format s)] 종료 코드: $code" | Out-File -FilePath $log -Append -Encoding utf8

$problems = Get-ChildItem -Path $outDir -Filter "*_email_problem.md" -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -ge $before }
$summaries = Get-ChildItem -Path $outDir -Filter "*_email_summary.md" -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -ge $before }

if ($problems) {
    Show-Alert "[미소] 메일 자동 정리 중 문제가 생겼어요. 보고서: $($problems[0].FullName)"
    exit 1
}
if ($code -ne 0 -or -not $summaries) {
    $f = Write-ProblemReport "Claude 실행이 정상적으로 끝나지 않았습니다 (종료 코드 $code, 결과 보고서 없음)"
    Show-Alert "[미소] 메일 자동 정리 실패. 보고서: $f"
    exit 1
}
exit 0
