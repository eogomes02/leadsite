# LeadSite

Aplicativo local em português para buscar negócios no OpenStreetMap, analisar a presença digital, organizar vendas e gerar sites estáticos. Não envia mensagens automaticamente. A consulta Places e provedores de IA são opcionais e usam as chaves do usuário.

## Instalar e abrir

Fechamento validado em **Windows x64, Node 26.13.0 e npm 11.20.0**. Use **npm 11.20 ou mais recente**, conforme `engines`, para aplicar a política de scripts de instalação. O projeto aceita Node 22.22.2+, 24.15+ e 26+ nas faixas de `package.json`. Instale uma versão compatível pelo [site oficial do Node.js](https://nodejs.org/). Não é necessário Node global adicional ao que está no PATH.

1. Extraia/clone o projeto em uma pasta de sua propriedade. Caminhos com espaços são aceitos.
2. No Windows, abra `iniciar.bat`. No macOS/Linux, execute `sh iniciar.command` / `sh iniciar.sh` pelo terminal. Os launchers Unix foram revisados, mas não executados nesses sistemas nesta entrega.
3. O launcher instala dependências com `npm ci` quando necessário, compila se faltar `.next/BUILD_ID` e abre o navegador. Primeiro uso precisa de internet. Mantenha o terminal aberto; Ctrl+C encerra o servidor.
4. Complete agência e contato OSM. O Nominatim exige e-mail de identificação; sem ele use coordenadas.
5. Em Ajustes, instale o verificador Chromium para auditorias completas. O download só começa ao confirmar pelo botão; pode exigir proxy/firewall liberado.

Comandos equivalentes, no PowerShell/terminal da pasta:

```text
npm ci
npm run build
npm start
```

Abra `http://127.0.0.1:3210`. O launcher procura até 100 portas a partir de `PORT` (3210 por padrão); `npm start` usa a porta exata `PORT` ou 3210. **Não exponha a porta na rede nem use proxy público.** O bind é somente 127.0.0.1. Para desenvolvimento: `npm run dev`.

**Atalho no Windows:** execute `npm run shortcut:install` e procure **LeadSite** no menu Iniciar. Abre uma janela própria, com ícone azul de maleta na barra de tarefas, sem terminal visível. Pode fixá-la pela opção normal do Windows **Fixar na barra de tarefas**. Abrir novamente traz a janela existente; fechar encerra o servidor iniciado pelo atalho. Usa Edge, Chrome ou Brave instalado, ou Chromium do Playwright, com perfil separado por checkout em `%LOCALAPPDATA%\LeadSite\browser-<id>`; não altera o navegador padrão. Se mover a pasta do projeto, execute o instalador do atalho novamente. Falhas ficam em `%LOCALAPPDATA%\LeadSite\launcher.log`, com aviso na tela. `iniciar.bat` continua disponível no modo navegador.

Depois de atualizar código/dependências, feche o app, rode `npm ci` e `npm run build`. O launcher não detecta automaticamente build antigo quando `.next/BUILD_ID` já existe. Se uma versão do npm bloquear o script do esbuild, consulte `npm install-scripts ls`; a autorização fica fixada à versão conhecida em `package.json`. Não habilite scripts de todos os pacotes indiscriminadamente. A compilação implícita de `better-sqlite3@13.0.3` é negada explicitamente: essa versão já inclui binários N-API. Isso evita uma falha conhecida do npm no Windows e não desativa testes. O ensaio limpo abriu o assistente e fez leitura/escrita SQLite sem Visual Studio. Veja [relato oficial](https://github.com/WiseLibs/better-sqlite3/issues/1516) e [política do npm](https://docs.npmjs.com/cli/commands/npm-ci/). Binário SQLite e esbuild foram exercitados após instalação limpa em pasta temporária nesta máquina; outros ABIs/sistemas podem exigir ferramentas nativas.

## Catálogo OSM local — L1/L2

Em **Buscar → Fonte da consulta → OSM local**, escolha Sudeste, Nordeste, Sul, Centro-Oeste ou Norte e clique **Baixar e importar**. O aplicativo mostra espaço livre, progresso por etapa e, ao concluir, data do extrato, contagens e recusas. A instalação roda em processo separado e continua ao navegar; **Cancelar instalação** preserva o progresso para **Retomar instalação**. Fechar o app interrompe o trabalho; reabra e retome. **Reiniciar instalação** começa outro trabalho preservando as bases anteriores. Atualizações só são ativadas depois da validação completa.

Reserve pelo menos 5 GiB para trabalho, além do download (a exigência cresce com o extrato). Bases antigas e parciais ficam preservados e ocupam disco; não há limpeza automática. A consulta por coordenadas usa só o SQLite local: R*Tree para candidatos, distância Haversine para o raio exato, mesmas categorias e pontuação. O mapa ainda baixa tiles OSM; busca por texto continua no Nominatim, identificado pelo contato dos Ajustes. **Overpass** permanece como fonte secundária selecionável. Sem catálogo, instale a região ou selecione Overpass; não há troca silenciosa de fonte.

**Conferir presença online** abre uma busca Google no navegador, sem raspagem nem API. Depois de conferir, use **Registrar / editar verificação** e grave a observação correspondente; os estados do L3 foram preservados e a fila rápida acrescenta **Não encontrado**. A evidência datada fica no SQLite, separada do catálogo; não cria lead nem inventa URL ou diagnóstico. Ao salvar explicitamente, o mesmo `osmRef` evita duplicação entre fontes. “Ainda não verificado” desfaz a confirmação corrente preservando seu histórico; exclusão definitiva remove a evidência e esse histórico. Ausência de URL no OSM não prova ausência de site.

O importador também funciona por CLI. Não é necessário instalar ferramentas GIS nem chave paga:

```text
npm run osm:local -- plan sudeste
npm run osm:local -- run sudeste
npm run osm:local -- status sudeste
npm run osm:local -- verify sudeste
```

`plan` consulta tamanho/ETag/checksum na Geofabrik. `run` baixa e importa; requer espaço para PBF/trabalho e mantém snapshots anteriores. `status` lê o manifesto local; `verify` confere SHA e integridade do SQLite ativo. Saída JSON por linha contém fase, progresso, espaço livre e `buildId`.

Ctrl+C cancela preservando parcial/checkpoint. Para retomar a importação, use `npm run osm:local -- resume`, seguido da região e do `buildId` mostrado na saída. `download` apenas transfere; `resume-download`, região e MD5 do plano retomam o snapshot datado mesmo em outro dia. `restart-download` e região obtêm um plano novo e reiniciam o parcial quando os metadados estiverem corrompidos. Uma transferência por região evita escrita concorrente; interrupção de processo libera o lock automaticamente.

`import` aceita, nesta ordem, região, caminho do PBF **relativo à pasta de dados**, MD5 publicado, tamanho em bytes e URL datada Geofabrik. Não aceita arquivo fora dessa pasta nem URL arbitrária. O catálogo fica em `data/osm-local` (ou no diretório configurado por LEADSITE_DATA_DIR), separado do CRM. Snapshots são imutáveis: só o ponteiro muda após validação, sem apagar o catálogo anterior. Ainda não existe limpeza automática; PBF, temporários e versões anteriores ocupam disco. O backup atual do CRM/sites não inclui esses catálogos.

O leitor próprio preserva IDs de 64 bits e resolve áreas/relations; dados ambíguos ou incompletos são contados como recusados, sem coordenadas inventadas. Pontos são representativos, não entradas exatas. A prova real do Sudeste, limites e método estão em [OSM_L1_REPORT.md](OSM_L1_REPORT.md), a validação pela interface em [OSM_L2_REPORT.md](OSM_L2_REPORT.md) e o contrato em SPEC §5.8. Para repetir o download/importação real em pasta isolada: `npx tsx scripts/validate-osm-local-ui.ts` após compilar (porta 3212 livre). Dados: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0.

## Dados de demonstração

```text
npm run seed:demo
npm run demo
```

Cria seis negócios **FICTÍCIOS**, identificados nos nomes/notas e por aviso na interface. Não há contatos nem coordenadas reais. Usa **data/demo**, separado do CRM principal; o seed é idempotente e recusa bases existentes que não sejam a demonstração. Não copia dados reais nem chama serviços externos. O segundo comando prepara e abre esse ambiente. O ensaio de fechamento usa `LEADSITE_DEMO_NAME=demo-release-<identificador>` para criar outra base fictícia isolada em data/, sem alterar o seu demo normal. Encerre-o antes de voltar ao app normal pelo launcher.

## Verificação rápida e análises dos carregados

Em Buscar → Fila de verificação, use **1 · Sem site**, **2 · Só rede social**, **3 · Tem site**, **4 · Não encontrado** e **N · Pular**. Confirmações avançam para o próximo negócio; Tem site pede URL e analisa antes de avançar. Atalhos funcionam fora dos campos de texto; **Z** desfaz a última observação. Google abre por nome/bairro/cidade, sem raspagem. Pular não registra verificação. Não encontrado exige conferência, sem afirmar encerramento nem ausência de website. O editor detalhado anterior continua disponível.

**Desfazer última verificação** restaura a observação anterior como novo evento e recusa versões desatualizadas. Não apaga URLs e diagnósticos já encontrados; conflitos ficam Verificar. A ordem inicial considera Contato, demanda da categoria e distância. Sem site/Só rede social usam presença80/68 mais demanda da SPEC (restaurantes90/78); fonte incompleta não vira Quente automaticamente.

**Analisar sites dos carregados** inicia até quatro análises simultâneas dos websites próprios informados no OSM, com progresso/cancelamento. Navegar, trocar fonte ou iniciar busca cancela os pedidos pendentes. Resultados confirmados ficam no SQLite, sem salvar negócios automaticamente no CRM; só o salvamento explícito cria leads e transfere diagnóstico correspondente. A migração0007 preserva verificações e acrescenta os diagnósticos temporários. Análises podem ser inconclusivas por bloqueio, DNS ou rede; respeite o relatório por data.

Prováveis órgãos públicos ficam ocultos por padrão e recebem selo ao serem exibidos pelo filtro. A heurística usa tags públicas e nomes como UPA, Clínica da Família e CRAS; pode errar e não declara propriedade pública como fato. O total de registros consultados não é reduzido; análise e salvamento em lote respeitam o filtro. Atualização cancelada com catálogo ativo mostra **Atualização cancelada; o catálogo atual está ok**.

### Provável, conferir — prioridade de verificação

O selo violeta **Provável, conferir** destaca registros OSM sem website nem redes informadas, com telefone BR válido ou número de WhatsApp válido, demanda D≥8, nome não genérico e sem sinalização de órgão público ou duplicidade. Website já conhecido no CRM e verificação humana anterior impedem a prioridade. Texto genérico como “sim” no WhatsApp não conta como número. A heurística de nome é lexical; não prova identidade/atividade. Duplicidades são avaliadas entre os carregados.

**estimativa baseada em dados do OSM; confirme antes de abordar**. Provável continua Não analisado e não muda pontos/pesos/limiares; aparece primeiro na lista e na fila, antes da ordenação escolhida. O filtro **Prováveis** e os contadores consideram os carregados; Prováveis é um subconjunto dos Não analisados, não some as duas contagens. Total no raio continua separado. Salvar individualmente mantém **Novo**, com marca **A verificar · provável**, sem confirmar ausência de site nem enviar mensagem.

O Painel mede a **taxa de confirmação dos prováveis** desde a implantação: registros OSM selecionados pelo app antes da verificação, incluindo temporários não salvos no CRM. Usa a observação manual mais recente, posterior à seleção: “nenhum site identificado” e “apenas redes sociais” no numerador; esses dois estados mais “site próprio encontrado” no denominador. Não encontrado, conflitos, desfeitas e pendentes ficam fora do denominador. Sem amostra, mostra **Ainda sem base verificada**. Não é prova de inexistência de website nem estimativa da área inteira; não há preenchimento retroativo. A migração0008 guarda só referência/data/versão da regra no mesmo SQLite, entra no backup e acompanha exclusão definitiva.

O portão comercial exige verificação humana para exibir/salvar **Quente**. Os seis vetores técnicos e seus números permanecem intactos: diagnóstico automático de site quebrado conserva 77/50/57 no vetor4, mas fica **Verificar** no produto até confirmação humana. Rótulos antigos não confirmados são corrigidos sem alterar pontos, notas, status ou valores; o backup pré-migração é automático. Filtros e Painel também protegem rótulos antigos/restaurados.

## L4 — Fila de triagem comercial

Após buscar, abra **Fila de verificação**. A lista mostra os registros carregados, com filtros de presença pendente/verificada, Não analisado, Verificar ou todos. Ordene por **potencial comercial estimado** (a oportunidade já calculada pelo L3), menor distância ou mais informações disponíveis. A ordenação não muda pontuação nem transforma dados ausentes em evidência. O detalhe mostra nome, categoria, localização, telefone, website do catálogo/CRM, redes, estado/data, motivos e possíveis duplicidades.

Abra **Conferir presença online**, confira por conta própria e use **Registrar verificação**. O registro continua aberto mesmo quando sai do filtro de pendentes; **Próximo negócio** avança explicitamente. Abrir Google não confirma nada. Indicadores de verificados/pendentes, quentes/mornos/frios, Não analisado/Verificar e salvos no CRM consideram todos os carregados, independentemente do filtro; o total no raio aparece separado. Limite inicial 150 e expansão explícita até 300 preservados. Registros OSM não são necessariamente empresas únicas.

**Salvar no CRM** é individual e explícito; verificar não salva automaticamente. Referência já salva exibe o link para o lead existente. Abra **Observações e acompanhamento** para acrescentar nota comercial sem substituir notas anteriores e criar tarefa com data/hora escolhida. Isso não envia mensagens. Observações comerciais exigem um lead salvo; não são guardadas como fichas temporárias paralelas. Se a consulta de vínculos com o CRM falhar, seu indicador fica **Não conferido**, com aviso. Uma resposta atrasada dessa consulta preserva salvamentos já confirmados; salvar novamente um registro existente mantém e mostra sua etapa real do funil.

**Histórico de verificações** funciona também antes de salvar o lead. A migração 0006 acrescenta somente o histórico no mesmo SQLite, preservando o estado corrente como primeiro evento conhecido; eventos antigos que não existiam não são inventados. A UI mostra as 20 observações mais recentes e o total; o banco mantém as demais. Exclusão definitiva limpa esse histórico junto com a verificação. A busca reaproveita a URL e a pontuação técnica dos leads já salvos, sem sobrescrevê-las pelos campos incompletos do catálogo.

Após navegar ou recarregar, **Retomar última busca local** relê a última área por coordenadas no SQLite, sem Overpass/Nominatim. A aba guarda apenas parâmetros validados e preferência Mapa/Fila em `sessionStorage`, não resultados, contatos ou verificações. Filtros/ordem/posição reiniciam; evidências confirmadas continuam no banco mesmo se fechar a aba, cancelar outra busca ou o navegador impedir esse armazenamento. Nesse caso, informe novamente a área. Rascunhos de notas/tarefas ainda não enviados não são persistidos: conclua antes de trocar de registro. Em outra aba, recarregue para ver alterações recentes.

Fluxo, migração, testes e limites em [L4_TRIAGE_REPORT.md](L4_TRIAGE_REPORT.md). Nenhuma importação, benchmark ou verificação externa em massa foi feita no L4.

## L3 — Qualificação dos leads

Website vazio no OSM significa **informação ausente**, não “negócio sem site”. Perfil social informado também não prova que só existam redes sociais. Sem evidência suficiente, a necessidade fica provisória na demanda da categoria, com selo **Não analisado**, e não entra em “Salvar quentes”. Os pesos e limiares anteriores foram mantidos para condições verificadas; mudou o critério para aplicá-los. Detalhes e comparação antes/depois em [L3_QUALIFICATION_REPORT.md](L3_QUALIFICATION_REPORT.md), contrato na SPEC §7.

Em cada cartão e no detalhe do CRM, abra **Motivos e evidências da classificação**: observações confirmadas, informações da fonte, lacunas, pendências e fatores do cálculo. “Conferir presença online” abre uma pesquisa Google em nova aba, sem scraping; abrir a pesquisa não registra confirmação. Abra **Registrar / editar verificação**, selecione site próprio encontrado, apenas redes sociais na verificação, nenhum site identificado na verificação ou ainda não verificado e clique **Registrar verificação**. A data vem do servidor. URL de site próprio é opcional e validada; resultados negativos de uma busca nunca provam inexistência.

Site encontrado continua **Não analisado** até avaliar sua qualidade. Conflitos entre URL informada e observação negativa ficam em **Verificar**. Trocar explicitamente a URL de um lead preserva URL/análise anteriores no histórico e descarta análise incompatível; análise em andamento não pode sobrescrever uma URL/verificação mais recente. Uma observação negativa ou social pode elevar prioridade de prospecção, sempre estimada e com ressalva de pesquisa pontual. Modelos salvos são preservados; desconhecidos recebem abordagem neutra, perguntando se já possuem site, em vez de alegar uma pesquisa não realizada.

Alertas de **Possível duplicidade** comparam nome normalizado e pontos a até 25 m entre os carregados; telefone/endereço iguais reforçam o indício. Não excluem, mesclam ou alteram nota automaticamente. Total no raio permanece separado dos carregados; qualificação, filtros, alertas e ações em lote consideram os carregados. Em consultas locais, **Carregar mais registros (até 300)** permite ampliar esse conjunto explicitamente. O raio/categorias da consulta concluída ficam registrados na origem; editar controles não altera silenciosamente o escopo dos resultados antigos.

Na atualização, a migração 0005 transfere confirmações antigas, guarda snapshots das notas/reasons anteriores, reclassifica uma vez e registra evento. Há backup antes da migração em base existente. Notas, contatos, funil, valores, tarefas e propostas não são substituídos pela reclassificação. O banco original usado neste desenvolvimento não foi migrado; compatibilidade foi exercitada em bases isoladas. Reinicie o app com build atualizado para aplicar a atualização normalmente.

Para recomputar **somente a comparação da classificação**, sem importação, benchmark ou verificação externa: `npx tsx scripts/report-lead-qualification.ts`. Exige o mesmo snapshot Sudeste da evidência anterior e lê os registros manuais em modo somente leitura. Gera `tests/fixtures/lead-qualification-report.json`. O validador de fontes agora escreve `search-source-validation-latest.json`, preservando o relatório histórico v1 usado na comparação.

## Identificação e conferência da busca

O seletor oferece **OSM local**, **OpenStreetMap online — Overpass** e Google opcional. Havendo Sudeste instalado, a tela o seleciona ao carregar o status; não é necessário baixar de novo. Ausência de região nunca provoca troca silenciosa para uma fonte online. Geocodificação de texto continua pelo Nominatim, mesmo quando os negócios vêm do SQLite local.

Confira **Origem dos resultados**: distingue catálogo local (região/data), requisição online ao Overpass e cache do Overpass (data de salvamento). Cache online não é o catálogo regional. A consulta local informa o total de registros no raio e quantos foram carregados: a interface carrega inicialmente os 150 mais próximos (expansão explícita até 300), depois ordena por oportunidade. Filtros e “Salvar quentes” atuam nos carregados. Contagem é de objetos OSM; um ponto e uma área podem representar o mesmo estabelecimento, exigindo conferência antes de tratá-los como empresas únicas. Total online não é garantido pelo Overpass.

O diário local **data/logs/search.ndjson** registra ID da consulta, origem, região/área/filtros, duração, quantidade, total local, código/motivo de erro e resultados por endpoint; não registra nomes, contatos, texto da busca, chaves ou corpos de resposta. Há rotação em 2 MiB e uma cópia anterior; nenhuma telemetria é enviada. O ID também vem na resposta/`X-Request-ID`. Com `LEADSITE_DATA_DIR`, os logs ficam na pasta de dados configurada.

Para validar Penha e Copacabana pela interface, **sem baixar/importar de novo**: após `npm run build`, execute `npx tsx scripts/validate-search-sources.ts` (porta 3213 livre, Chromium instalado e catálogo Sudeste disponível). O script copia o catálogo existente para um ambiente temporário, isola o CRM, bloqueia Overpass/recursos externos, compara com leitura independente do SQLite e não salva leads reais. Sem base disponível, para com orientação de importação. Resultados e limitações: [SEARCH_VALIDATION_REPORT.md](SEARCH_VALIDATION_REPORT.md).

## Uso

- **Buscar:** selecione local/categorias/raio, consulte OSM e salve os negócios desejados. Serviços públicos podem falhar; “Status das fontes” mostra o último resultado por endpoint. Use retentativa ou resultado salvo da mesma área. [OVERPASS.md](OVERPASS.md) descreve `npm run diag:overpass`.
- **Leads/Funil/Hoje:** cadastre, importe CSV, analise sites, registre notas e acompanhe tarefas. “Não contatar” bloqueia preparação de mensagens. Bloqueio de robô/timeout é inconclusivo, não prova site fora do ar.
- **Propostas:** revise preços, condições, Pix e contrato. O app prepara texto ou abre o canal; você confere e envia. Valores são armazenados em centavos.
- **Estúdio:** informe fatos reais, gere sem IA ou configure provedor/modelo. Chips e comandos como `cor: #205a54`, `título: seu texto`, `ocultar mapa`, `regenerar faq` funcionam localmente. Cada geração salva versão imutável. Prosa com IA fica limitada às capacidades visuais explicitamente pedidas; textos exigem comando literal ou edição dos dados.
- **Publicar:** o portão verifica a versão; confirme os serviços antes de baixar ZIP. Extraia o pacote e siga LEIA-ME.txt para hospedagem estática. Salve a URL publicada e associe o lead para reutilizá-la no preparador de propostas. Link de prévia local só funciona neste computador.
- **Briefing:** exporta dados informados, design, restrições e arquivos para outra ferramenta, sem chamar API. Você decide o que compartilhar.

Fotos/logos precisam de alt e autorização; fontes próprias devem permitir redistribuição. Não são criados depoimentos, preços, serviços ou resultados de negócio para preencher lacunas. O medidor de completude orienta dados faltantes; não certifica veracidade.

## Internet, chaves e privacidade

CRM e geração Sem IA funcionam localmente. Consulta de negócios por coordenadas no catálogo instalado não precisa de Overpass nem internet. Geocodificação por texto, OpenStreetMap online/Overpass, tiles do mapa, análise de sites, instalação inicial/Chromium e serviços opcionais precisam de rede. Não há telemetria do LeadSite. Lighthouse roda localmente com envio de erros desativado.

Places permanece uma consulta temporária: não grava fichas no CRM. Tetos e confirmações limitam tentativas deste app, não outras aplicações/contas. Consulte [GOOGLE.md](GOOGLE.md) para custos, armazenamento e dúvida sobre finalidade de prospecção.

Use o Google como **radar temporário**: confira os contadores mensal/diário e confirme o custo antes de cada consulta. Erros401/403 mostram o status do Google e orientação; tentativas iniciadas continuam contabilizadas, sem repetição automática. Se o contador local não puder ser atualizado, novas consultas ficam bloqueadas até **Atualizar contador local** funcionar. Cancelar/sair aborta o pedido pendente; não garante estorno da tentativa já iniciada.

Cada resultado oferece **Abrir no Google Maps** e **Adicionar lead manualmente**. O segundo abre campos vazios, sem nome, URL, ID ou qualquer outro dado do resultado. Digite somente informações obtidas independentemente, do próprio negócio ou do site dele; não copie conteúdo Google. Não há exportação da lista Google nem gravação de nomes/IDs/URLs/créditos em banco/cache/arquivos/logs. Os resultados são descartados ao sair/recarregar. Para habilitar, os dois links de termos/privacidade são obrigatórios e HTTPS públicos; devem apontar para páginas reais e com conteúdo adequado, cuja publicação/veracidade o app não certifica. O fluxo não resolve sozinho a dúvida contratual sobre finalidade registrada em GOOGLE.md.

“Como chegar” abre Google Maps sem chave. O mapa incorporado é opcional, exige chave pública própria da Embed API, domínio autorizado por referenciador HTTP e restrição apenas à Embed API. Só é carregado após clique do visitante. A prévia sandbox pode ser recusada pelo referenciador; teste no domínio publicado. A chave Places/IA nunca é reutilizada nesse campo.

IA externa pode cobrar e recebe o pedido autorizado e metadados de design; nomes, textos de negócios, sites analisados, anexos e chaves não entram nesse contexto. São aceitos somente patches Zod com escopo autorizado; o modelo não escreve HTML nem executa ferramentas. Ollama usa 127.0.0.1:11434; compatíveis locais permitem portas 1234/8000/8080 e rotas específicas. Configure modelo instalado/disponível; não há assinatura paga obrigatória.

## Armazenamento, PIN e backup

Dados em `data/leadsite.db`, arquivos em `data/sites/`, chave de cifra em `data/.secret`. `LEADSITE_DATA_DIR` seleciona outra pasta local. **Banco e arquivos não são cifrados integralmente**; proteja sua conta do Windows, disco e cópias. Chaves privadas usam AES-256-GCM; PIN usa scrypt e controla acesso no servidor com sessão assinada de até 12 horas. Não protege contra administrador ou outro programa que leia seus arquivos. Não esqueça o PIN; não há recuperação remota.

Prévia com PIN usa uma credencial temporária na URL, válida por uma hora e restrita à leitura daquela versão. Não compartilhe esse link como se fosse público. Alterar o PIN invalida as credenciais anteriores. A prévia continua sem `allow-same-origin`.

Faça backup em Ajustes ou `npm run backup`. O backup inclui banco/sites, mas **não inclui `.secret`**. Guarde essa chave separadamente, em local seguro; sem a chave original será necessário informar novamente segredos depois de restaurar. Dados criptografados do backup não devem ser tratados como utilizáveis sem ela. Backups antigos podem reintroduzir dados apagados e merecem política de retenção própria. Restaure pela interface; não substitua manualmente SQLite/WAL com o servidor aberto.

## Verificação e relatórios

```text
npm run verify
npm run test:coverage
npm run validate:sites
npm run validate:chromium-install
npm run licenses
npm audit
```

`verify` executa tipos, lint, unitários, build e E2E com dados/rede simulados. `validate:sites` faz auditoria real mobile dos seis cenários sintéticos e grava métricas em `tests/fixtures/site-quality-report.json`. As notas variam por execução/máquina; não equivalem a dados de usuários reais. Instalação real do Chromium é opt-in, baixa navegador em pasta temporária exclusiva e pode levar minutos; não remove seu cache existente.

Fechamento final em [FINAL_RELEASE_REPORT.md](FINAL_RELEASE_REPORT.md); ensaio reproduzível do demo: `npx playwright test --config playwright.demo.config.ts`. Ele inicia `npm run demo` em pasta exclusiva e consulta um pequeno catálogo SQLite **FICTÍCIO** pelo backend real, sem mock da busca: dois registros no raio, um provável, salvamento Novo/a verificar, confirmação humana somente sintética e correção posterior para site encontrado. Não valida negócios reais nem repete importação OSM. A análise de example.com, geração Sem IA, Pix/contrato, preparação/cópia da mensagem e restauração são executadas de verdade no ambiente isolado; nenhum envio/pagamento. A cópia requer permissão do navegador; se bloqueada, há instrução em português para copiar o texto visível. Para repetir o primeiro uso limpo no Windows: `node scripts/validate-clean-launcher.mjs` (internet, Chromium já instalado e porta 3236 livre); o ensaio cria uma cópia temporária sem dependências/build, não usa o CRM principal e desativa apenas a abertura automática do navegador padrão. A análise individual também permite cancelar; cancelamento/navegação preservam o diagnóstico anterior.

Confiabilidade das verificações: redes sociais já conhecidas no CRM excluem o selo Provável, mesmo que faltem no catálogo. URLs descobertas ficam preservadas no histórico, inclusive ao desfazer uma observação ou salvar posteriormente; conflito entre uma URL conhecida e “Sem site”/“Só rede social” fica **Verificar**. A taxa do Painel exclui conflitos e revisões antigas sem contexto suficiente; não inventa acertos retrospectivos. Migração0009 acrescenta contexto ao histórico existente, com backup automático antes de migrar; não muda pesos/vetores nem apaga dados. Confira uma URL antiga antes de abordar: o app não certifica se ainda pertence ao negócio.

Resultado, limites e evidências anteriores: [M9_REPORT.md](M9_REPORT.md), [SECURITY.md](SECURITY.md), [SECURITY_REVIEW.md](SECURITY_REVIEW.md), [THIRD_PARTY.md](THIRD_PARTY.md). O estudo [OSM_LOCAL.md](OSM_LOCAL.md) evoluiu para L1/L2 implementados: consulta de negócios local validada em [SEARCH_VALIDATION_REPORT.md](SEARCH_VALIDATION_REPORT.md); geocodificação e tiles continuam dependências online. Não houve publicação externa nem validação de chaves/modelos pagos.

