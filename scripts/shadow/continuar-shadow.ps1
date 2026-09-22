# Continua o SHADOW PILOT - launcher do Windows.
#
# Existe porque eu entreguei um comando Bash (`set -a && . ./.env.staging`) para rodar no
# PowerShell, onde `set` e alias de Set-Variable: o shell pediu Name[0], Name[1]... e o
# Bruno teve que interromper. Incompatibilidade de shell, nao erro dele.
#
# ARQUIVO EM ASCII PURO, de proposito. Um .ps1 com acento sem BOM e lido em ANSI pelo
# powershell.exe 5.1 e quebra o parser - ja aconteceu com o enroll da chave da OpenAI.
#
# Este arquivo NAO esta em ARQUIVOS_DO_HARNESS: criar o launcher nao altera o
# SHADOW_HARNESS_FINGERPRINT e nao encerra o pilot em andamento.
#
# A chave NUNCA e lida, impressa ou passada por argumento. So o CAMINHO dela vai no
# ambiente; quem le o arquivo e o proprio runtime.

$ErrorActionPreference = "Stop"

function Encerrar($Mensagem, $Cor) {
    Write-Host ""
    Write-Host "  $Mensagem" -ForegroundColor $Cor
    Write-Host ""
    Write-Host "  Pressione Enter para fechar." -ForegroundColor DarkGray
    [void](Read-Host)
}

# A janela nunca pode sumir sem explicacao.
trap {
    Encerrar "ERRO: $($_.Exception.Message)" "Red"
    exit 1
}

# Raiz do projeto = duas pastas acima deste script.
$Raiz = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $Raiz

Write-Host ""
Write-Host "  Casa Roxa - Shadow Pilot" -ForegroundColor Magenta
Write-Host "  ------------------------"
Write-Host "  projeto: $Raiz"
Write-Host ""

# ---- .env.staging ----
$Env_ = Join-Path $Raiz ".env.staging"
if (-not (Test-Path $Env_)) {
    Encerrar "Nao encontrei .env.staging em $Raiz" "Red"
    exit 1
}

$Carregadas = 0
foreach ($Linha in Get-Content $Env_) {
    $t = $Linha.Trim()
    if ($t.Length -eq 0 -or $t.StartsWith("#")) { continue }
    $i = $t.IndexOf("=")
    if ($i -lt 1) { continue }
    $Nome = $t.Substring(0, $i).Trim()
    $Valor = $t.Substring($i + 1).Trim().Trim('"').Trim("'")
    if ($Nome -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { continue }
    Set-Item -Path "Env:$Nome" -Value $Valor
    $Carregadas++
}
Write-Host "  .env.staging: $Carregadas variaveis carregadas" -ForegroundColor DarkGray

# ---- credencial: so o CAMINHO, nunca o valor ----
$Chave = Join-Path $Raiz "secrets\openai_api_key"
if (-not (Test-Path $Chave)) {
    Encerrar "Credencial nao encontrada em secrets\openai_api_key. Rode INSERIR-CHAVE-OPENAI.cmd antes." "Red"
    exit 1
}
$env:OPENAI_API_KEY_FILE = $Chave
$env:PUBLIC_DOMAIN = "casaroxa.com.br"

# Chave SSH em caminho do WINDOWS.
#
# O default dentro do replay.ts e "/c/Users/PC/.ssh/infra_2026", que e caminho do Git
# Bash: o ssh.exe do Windows nao resolve isso e devolve "Identity file not accessible".
# Funcionava no bash e falha aqui - a mesma classe do erro que trouxe este launcher.
#
# Corrigido AQUI de proposito: replay.ts esta em ARQUIVOS_DO_HARNESS, e edita-lo mudaria
# o SHADOW_HARNESS_FINGERPRINT e encerraria o SHADOW-PILOT-02 em andamento. O launcher
# nao entra no hash.
$ChaveSsh = Join-Path $env:USERPROFILE ".ssh\infra_2026"
if (-not (Test-Path $ChaveSsh)) {
    Encerrar "Chave SSH nao encontrada em $ChaveSsh" "Red"
    exit 1
}
$env:SHADOW_SSH_KEY = $ChaveSsh

Write-Host "  credencial configurada: sim" -ForegroundColor DarkGray
Write-Host "  PUBLIC_DOMAIN: $env:PUBLIC_DOMAIN" -ForegroundColor DarkGray
Write-Host ""
Write-Host "  Rodando o batch. Pode demorar alguns minutos se houver mensagens novas." -ForegroundColor Yellow
Write-Host ""

# ---- banco de staging (as tools do agente rodam contra ele) ----
& docker start casa-roxa-staging-pg *> $null
$Pronto = $false
for ($i = 0; $i -lt 20; $i++) {
    & docker exec casa-roxa-staging-pg pg_isready -U staging -d casa_roxa_staging *> $null
    if ($LASTEXITCODE -eq 0) { $Pronto = $true; break }
    Start-Sleep -Seconds 3
}
if (-not $Pronto) {
    Encerrar "O Postgres de staging nao subiu. Abra o Docker Desktop e tente de novo." "Red"
    exit 1
}

# ---- batch ----
& npx tsx scripts/shadow/replay.ts
$Codigo = $LASTEXITCODE

Write-Host ""
if ($Codigo -eq 0) {
    Encerrar "Batch concluido." "Green"
} else {
    Encerrar "O batch terminou com erro (codigo $Codigo). A mensagem acima diz o motivo." "Red"
}
exit $Codigo
