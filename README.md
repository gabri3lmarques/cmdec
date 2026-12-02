# Visualizador de radar

Aplicação Node.js para visualizar volumes Rainbow 5 (`.vol`) de Chapecó e ODIM HDF5 (`.h5`/`.hdf5`) de Porto Alegre (POA). O navegador lê os volumes e desenha overlays georreferenciados independentes sobre um mapa Leaflet; é possível exibir Chapecó e POA ao mesmo tempo, com campo e elevação próprios para cada radar. Também permite desenhar áreas, salvá-las no MariaDB e exportá-las em KML. O servidor consulta as fontes, baixa os arquivos e os mantém numa pasta local.

## Executar

Requer Node.js 22.12 ou superior para o build do frontend React/Vite.

```powershell
npm install
Copy-Item .env.example .env
```

Preencha `.env` com a senha FTP e uma credencial de serviço do Google Cloud com permissão de leitura no bucket. Para o GCS, configure `GOOGLE_CLIENT_EMAIL` e `GOOGLE_PRIVATE_KEY`; a chave privada pode ser fornecida com `\n` no lugar das quebras de linha. Como alternativas, use `GOOGLE_CREDENTIALS_JSON_B64` ou `GOOGLE_APPLICATION_CREDENTIALS` apontando para um arquivo local. Não coloque credenciais no navegador nem as versione no repositório.

```powershell
npm start
```

Para desenvolver, use dois terminais: `npm start` inicia as APIs e a coleta local; `npm run dev` abre o frontend React/Vite em `http://localhost:5173`. O proxy do Vite encaminha chamadas de API para o servidor na porta 3000. Para executar a versão compilada localmente, rode `npm run build` e depois `npm start`.

Em produção, o Node serve o frontend compilado em `dist/` e mantém as APIs, autenticação, MariaDB e coleta dos radares. No deploy Node.js da Hostinger conectado ao GitHub, configure o comando de build como `npm run build` e mantenha o comando de inicialização `npm start`; os pushes continuam disparando os deploys pelo mesmo repositório.

Abra a interface local em `http://localhost:5173` no modo de desenvolvimento. O servidor consulta cada fonte a cada 30 segundos por padrão, baixa o dBZ mais recente de Chapecó e os 10 ODIM mais recentes de POA. A tela acompanha os dois radares por padrão; use as caixas de seleção para ocultar ou exibir cada um e os seletores ao lado para escolher o volume automático mais recente ou um arquivo anterior. Campo, elevação e opacidade são configurados separadamente em cada radar. O botão **Loop · 1 s** percorre os volumes salvos daquele radar; **Pausar** mantém o volume atual. Use a ferramenta de polígono no canto superior direito. Ao passar o mouse sobre uma área, os botões contextuais permitem excluí-la, editar seus vértices ou criar um alerta. O alerta gera uma mensagem copiável e seus dados são incluídos no KML exportado. Também é possível abrir um arquivo local para acrescentá-lo ao mapa.

O acesso à plataforma é protegido por login. Configure `AUTH_USERNAME` e `AUTH_PASSWORD` no `.env` local e no painel do deploy. A sessão expira após 8 horas; use **Sair** para encerrá-la. Em produção, publique a aplicação por HTTPS.

Os arquivos ficam em `data/radars/chapeco` e `data/radars/poa` por padrão. Configure `RADAR_DATA_DIR` para apontar para armazenamento persistente no ambiente de hospedagem. As variáveis de intervalo, retenção, bucket e prefixo estão documentadas em `.env.example`.

## MariaDB

Configure `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` e `DB_PASSWORD` no `.env` local ou no painel de variáveis do deploy. O host/porta padrão deste ambiente é `srv806.hstgr.io:3306`; preencha o nome do banco, usuário e senha com os valores fornecidos pelo provedor. Não versione nem envie os segredos no chat.

As áreas KML são armazenadas na tabela `radar_kml_areas`, criada automaticamente na primeira chamada à API de áreas. A geometria, o nome, os campos do alerta e o texto gerado são salvos juntos. Reabra o alerta pelo botão contextual da área para editar os dados e salvar a versão atualizada. Em bancos que já tinham a tabela sem a coluna `alert_json`, a API adiciona a coluna automaticamente.

Teste a conexão com uma consulta somente de leitura (`SELECT 1`):

```powershell
npm run db:check
```

O módulo [database.mjs](database.mjs) também exporta `getDatabasePool()` para as futuras rotinas de leitura e gravação da aplicação.

## API local

- `GET /api/radars`: estado das coletas e lista de arquivos armazenados.
- `GET /api/radars/file/{chapeco|poa}/{nome}`: serve um volume baixado.
- `POST /api/auth/login`, `GET /api/auth/session` e `POST /api/auth/logout`: autenticação da plataforma.
- `GET /api/areas`: lista as áreas KML salvas.
- `POST /api/areas`: cria uma área KML.
- `PUT /api/areas/{id}`: atualiza nome, geometria e alerta.
- `DELETE /api/areas/{id}`: exclui uma área KML.

Sem credenciais, o servidor web ainda inicia e o seletor de arquivo manual funciona; o estado da API mostra qual configuração de coleta falta.
