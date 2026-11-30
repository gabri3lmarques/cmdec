# Visualizador de radar

Aplicação Node.js para visualizar volumes Rainbow 5 (`.vol`) de Chapecó e ODIM HDF5 (`.h5`/`.hdf5`) de Porto Alegre (POA). O navegador lê e desenha os volumes; o servidor consulta as fontes, baixa os arquivos e os mantém numa pasta local.

## Executar

Requer Node.js 18 ou superior.

```powershell
npm install
Copy-Item .env.example .env
```

Preencha `.env` com a senha FTP e uma credencial de serviço do Google Cloud com permissão de leitura no bucket. Para o GCS, configure `GOOGLE_CLIENT_EMAIL` e `GOOGLE_PRIVATE_KEY`; a chave privada pode ser fornecida com `\n` no lugar das quebras de linha. Como alternativas, use `GOOGLE_CREDENTIALS_JSON_B64` ou `GOOGLE_APPLICATION_CREDENTIALS` apontando para um arquivo local. Não coloque credenciais no navegador nem as versione no repositório.

```powershell
npm start
```

Abra `http://localhost:3000`. O servidor consulta cada fonte a cada 30 segundos por padrão, baixa o dBZ mais recente de Chapecó e os 10 ODIM mais recentes de POA. A tela abre automaticamente o último volume de Chapecó por padrão. No seletor **Radar e volume**, escolha POA para acompanhar esse radar automaticamente, selecione um volume anterior ou volte a abrir um arquivo local.

Os arquivos ficam em `data/radars/chapeco` e `data/radars/poa` por padrão. Configure `RADAR_DATA_DIR` para apontar para armazenamento persistente no ambiente de hospedagem. As variáveis de intervalo, retenção, bucket e prefixo estão documentadas em `.env.example`.

## API local

- `GET /api/radars`: estado das coletas e lista de arquivos armazenados.
- `GET /api/radars/file/{chapeco|poa}/{nome}`: serve um volume baixado.

Sem credenciais, o servidor web ainda inicia e o seletor de arquivo manual funciona; o estado da API mostra qual configuração de coleta falta.
