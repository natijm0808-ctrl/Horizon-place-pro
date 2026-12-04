# Horizon Place (protótipo v0.3)

Abrigo de servidores web (API) em Node.js/PHP, sem login. Acesso por código de sala de até 4 dígitos.

## Rodar
    node server.js      # Node 18+ (PHP opcional, para .php)
    abra http://localhost:3000   (NÃO abra o index.html direto do arquivo)

## Acesso
- Só o código: entra como VISITANTE (vê nome e estado dos servidores).
- Código + token (salvo no navegador de quem criou) ou chave de recuperação: entra como DONO.

## Decisões
- Servidor = processo Node.js/PHP criado de UM arquivo por link; é o back-end (API) de um site hospedado em outro lugar.
- Hibernação por inatividade (requisições da API contam). Só o dono acorda. Hibernando => 503.
- Ao hibernar, arquivos criptografados (AES-256-GCM); chave do Horizon em keys/keystore.json.
- Limite de tentativas por IP, expiração de salas, CORS por servidor.

## Homenagem
A logo (public/logo.css) é uma ilustração estilizada em CSS puro em homenagem a Linus Torvalds, criador do Linux e do Git.

## AVISO
Protótipo SEM isolamento: não rode código de terceiros. Em produção use containers sem privilégios, limites de CPU/RAM, rede restrita e KMS/Vault.
