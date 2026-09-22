# Insercao da credencial da OpenAI - Windows.
#
# Equivalente ao scripts/enroll-openai-key.sh, com os MESMOS invariantes de seguranca.
# Existe porque a shell do agente roda sem TTY: o script bash recusa pipe (corretamente),
# entao a insercao precisa de um console interativo de verdade, aberto na sessao do Bruno.
#
# ESTE ARQUIVO E DELIBERADAMENTE SEM ACENTOS.
# O .cmd chama powershell.exe 5.1, que le .ps1 na pagina de codigo ANSI quando nao ha BOM,
# corrompe caracteres acentuados e quebra o parser. Manter o arquivo em ASCII puro remove
# a classe inteira do problema, independente de BOM, interpretador ou locale.
#
# Contrato de seguranca (nao muda por causa do sistema operacional):
#   entrada oculta ............ Read-Host -AsSecureString, nada aparece na tela
#   sem argumento de comando .. o valor nunca e parametro; Get-Process nao ve
#   sem historico ............. Read-Host nao entra no historico
#   escrita atomica ........... grava em temporario no mesmo diretorio e renomeia
#   permissao restrita ........ ACL so para o dono, heranca removida
#   nada em stdout/stderr ..... o valor nao e impresso, nem em pedaco

param(
    [string]$Destino = "$PSScriptRoot\..\secrets\openai_api_key"
)

$ErrorActionPreference = "Stop"

function Encerrar($Mensagem, $Cor) {
    Write-Host ""
    Write-Host "  $Mensagem" -ForegroundColor $Cor
    Write-Host ""
    Write-Host "  Pressione Enter para fechar." -ForegroundColor DarkGray
    [void](Read-Host)
}

# A janela NUNCA pode fechar sem explicacao. Sem isto, um erro fecha o console antes de a
# pessoa conseguir ler qualquer coisa - foi exatamente o que aconteceu na primeira tentativa.
trap {
    Encerrar "ERRO: $($_.Exception.Message)" "Red"
    exit 1
}

$Destino = [System.IO.Path]::GetFullPath($Destino)
$Dir = Split-Path -Parent $Destino

Write-Host ""
Write-Host "  Casa Roxa - credencial da OpenAI" -ForegroundColor Magenta
Write-Host "  --------------------------------"
Write-Host "  Destino: $Destino"
Write-Host ""

if (-not (Test-Path $Dir)) { New-Item -ItemType Directory -Path $Dir -Force | Out-Null }

Write-Host "  Cole a chave e tecle Enter." -ForegroundColor Yellow
Write-Host "  Nada aparece na tela enquanto voce cola - e de proposito." -ForegroundColor DarkGray
Write-Host ""
Write-Host "  Chave: " -NoNewline

$Segura = Read-Host -AsSecureString

# Converte so no instante de gravar, e libera a memoria nao gerenciada em seguida.
$Ptr = [System.Runtime.InteropServices.Marshal]::SecureStringToGlobalAllocUnicode($Segura)
try {
    $Valor = [System.Runtime.InteropServices.Marshal]::PtrToStringUni($Ptr)
} finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeGlobalAllocUnicode($Ptr)
}

if ([string]::IsNullOrWhiteSpace($Valor)) {
    Encerrar "Valor vazio. Nada foi gravado." "Red"
    exit 1
}

# Unica validacao e "nao vazio". Checar prefixo ou tamanho recusaria credencial boa quando
# o formato mudar - e o formato muda.

$Eu = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$Tmp = Join-Path $Dir ([System.IO.Path]::GetRandomFileName())

try {
    # UTF8 SEM BOM aqui: um BOM no inicio do arquivo viraria parte da chave e a
    # autenticacao falharia de um jeito confuso de diagnosticar.
    [System.IO.File]::WriteAllText($Tmp, $Valor.Trim(), (New-Object System.Text.UTF8Encoding $false))

    # ACL restrita ANTES de o arquivo ocupar o destino final.
    $Acl = Get-Acl $Tmp
    $Acl.SetAccessRuleProtection($true, $false)
    foreach ($Regra in @($Acl.Access)) { [void]$Acl.RemoveAccessRule($Regra) }
    $Acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($Eu, "FullControl", "Allow")))
    Set-Acl -Path $Tmp -AclObject $Acl

    Move-Item -Path $Tmp -Destination $Destino -Force
} finally {
    if (Test-Path $Tmp) { Remove-Item $Tmp -Force -ErrorAction SilentlyContinue }
    $Valor = $null
    [System.GC]::Collect()
}

$Bytes = (Get-Item $Destino).Length

Write-Host ""
Write-Host "  Gravado." -ForegroundColor Green
Write-Host "    tamanho: $Bytes bytes"
Write-Host "    acesso:  somente $Eu"
Write-Host ""
Write-Host "  O conteudo NAO foi exibido - nem um pedaco." -ForegroundColor DarkGray
Write-Host "  Prefixo de chave ainda e chave." -ForegroundColor DarkGray

Encerrar "Pronto. Pode fechar - o agente continua sozinho." "Cyan"
