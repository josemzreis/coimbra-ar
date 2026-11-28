# Ar de Coimbra

Web app (PWA) com o mapa da qualidade do ar e do pólen em Coimbra, por zonas. Inclui reportes dos utilizadores (estilo Waze), feedback, doação, Premium por WhatsApp (4 €/mês) e um painel com estatísticas.

- App: `/`
- Painel de administração: `/admin` (visitas, feedback, números de telemóvel, exportação CSV)

Sem dependências: basta Node.js 22.13 ou superior. Pronta a publicar na Vercel (ver "Pôr online").

## Experimentar no computador

```bash
npm run demo          # dados simulados, palavra-passe do admin: teste (base de dados à parte, em data-demo/)
# abrir http://localhost:3000  e  http://localhost:3000/admin
```

Para usar dados reais: `cp .env.example .env`, preencher e depois `npm start`.

## O que faz cada parte

| Parte | Como funciona |
|---|---|
| Mapa | 13 zonas de Coimbra. Os dados vêm do Open-Meteo (modelo CAMS do Copernicus), com previsão a 4 dias. O servidor guarda-os em cache durante 30 minutos. |
| Camadas | "Ar" mostra o índice europeu de qualidade do ar (PM2,5, PM10, NO₂, ozono). "Pólen" mostra gramíneas, oliveira, bétula, amieiro, artemísia e ambrósia. |
| Reportar | Os utilizadores marcam no mapa pólen, fumo, poeira, escapes ou mau cheiro. Os reportes ficam visíveis durante 12 horas. |
| Feedback | Respostas "Útil? Sim/Não" e comentário opcional. |
| Doação | Botão para um link de doação, número MB WAY e IBAN, com botão de copiar. Os cliques são contados. |
| Premium | Pede o nome, o telemóvel, os pólenes de interesse e o consentimento, e depois abre o pagamento no Stripe. |
| Alertas | Todos os dias às 8h há um alerta, se o pólen estiver alto ou o ar fraco. À segunda-feira às 9h é enviado o resumo semanal. |
| Painel | Visitantes únicos, visitas por dia, % em telemóvel, quem instalou a app, feedback, subscritores com número, mensagens enviadas e exportação CSV. |

## Pôr online (Vercel)

Na Vercel, os ficheiros de `public/` são servidos pela CDN e a API corre como função serverless (`api/index.js`). Como a Vercel não tem disco persistente, a base de dados fica no **Turso** (SQLite alojado, plano gratuito chega), e os alertas são disparados pelo **Vercel Cron**.

1. **GitHub:** envie este repositório para o GitHub (por exemplo com o GitHub Desktop: *Add Existing Repository* → *Publish repository*, de preferência **privado**).
2. **Vercel:** em vercel.com → *Add New… → Project* → importe o repositório. Não mude nada nas definições de build: o `vercel.json` já trata de tudo.
3. **Turso:** no projeto da Vercel → *Storage* (ou *Integrations*) → *Turso* → criar uma base de dados na região **Irlanda (eu-west-1)**, a mesma onde correm as funções (`dub1` no `vercel.json`). A integração preenche `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`. As tabelas são criadas sozinhas no primeiro pedido.
   - Sem a integração: crie a base em turso.tech, e copie o URL (`libsql://…`) e um token para essas duas variáveis.
4. **Variáveis de ambiente** (*Settings → Environment Variables*): pelo menos `ADMIN_PASSWORD`, `APP_SECRET`, `CRON_SECRET` e `CONTACT_EMAIL`. As restantes (Stripe, WhatsApp, doação) estão no `.env.example`. **Depois de mudar variáveis, faça *Redeploy*.**
5. **Verificar:** abra `/admin`. Se aparecer o aviso "Base de dados temporária" ou "Alertas automáticos desligados", falta o passo 3 ou o `CRON_SECRET`.
6. **Domínio (opcional):** *Settings → Domains*. Atualize depois o redirecionamento do Stripe e o URL do webhook.

Notas sobre a Vercel:
- **Alertas:** o Vercel Cron chama `/api/cron` uma vez por dia às 8h UTC (8h em Lisboa no inverno, 9h no verão; no plano gratuito pode chegar até 59 minutos depois). Envia o alerta do dia e, à segunda-feira, também o resumo semanal. Nunca envia o mesmo alerta duas vezes no mesmo dia.
- **Dados do ar:** a resposta de `/api/air` fica em cache na CDN da Vercel durante 30 minutos, por isso o Open-Meteo é chamado poucas vezes, mesmo com muitas visitas.
- **Limite de pedidos:** o limite contra abusos (pedidos por minuto) é guardado em memória em cada instância, por isso trava abusos simples, mas não ataques distribuídos.

### Alternativa: servidor com disco

A app continua a funcionar como servidor normal (`npm start`), com a base de dados SQLite em `DATA_DIR`. Serve, por exemplo, para uma VPS (Hetzner, ~4 €/mês) com pm2 ou systemd, atrás de nginx ou Caddy com HTTPS, ou para o Railway com um Volume em `/data`. Nesse caso, os alertas são verificados de 5 em 5 minutos pelo próprio servidor e não é preciso Turso nem `CRON_SECRET`.

Precisa de HTTPS para a app ser instalável no telemóvel e para a localização funcionar (a Vercel já trata disso).

## Ligar os pagamentos (Stripe)

1. Em stripe.com, crie um produto "Ar de Coimbra Premium" com preço recorrente de 4 €/mês.
2. Crie um **Payment Link** e, em "After payment", defina o redirecionamento para `https://O-SEU-DOMINIO/?pago=1`. Ative MB WAY e cartão.
3. Ponha o link em `STRIPE_PAYMENT_LINK`.
4. Em Developers → Webhooks, adicione o endpoint `https://O-SEU-DOMINIO/api/stripe-webhook` com os eventos `checkout.session.completed` e `customer.subscription.deleted`, e copie o segredo para `STRIPE_WEBHOOK_SECRET`.

Quando a pessoa paga, fica "ativo" automaticamente e recebe uma mensagem de boas-vindas. Enquanto o Stripe não estiver ligado, os registos ficam como "pagamento pendente" e pode ativá-los à mão no painel (por exemplo, se a pessoa pagar por MB WAY).

## Ligar o WhatsApp

As mensagens automáticas exigem a **WhatsApp Business Platform (Cloud API)** da Meta:
1. Em developers.facebook.com, crie uma app do tipo Business e adicione o produto WhatsApp. Registe um número que não esteja a ser usado na app normal do WhatsApp.
2. Crie um template de mensagem do tipo "Utility", com o nome `alerta_ar`, em Português (PT), e o corpo `{{1}}`. Espere pela aprovação.
3. Gere um token permanente (System User) e copie-o para `WHATSAPP_TOKEN`. Copie o Phone Number ID para `WHATSAPP_PHONE_NUMBER_ID`.
4. No painel, use "Enviar mensagem de teste aos ativos".

A Meta cobra por cada mensagem de template enviada (em Portugal, algumas cêntimos). Sem WhatsApp configurado, as mensagens ficam registadas no painel com o estado "não enviado", e pode enviá-las à mão pelo link wa.me de cada número.

## Notas importantes

- **Precisão por zona:** o modelo CAMS tem cerca de 10 km de resolução, por isso zonas vizinhas mostram valores parecidos. Os reportes dos utilizadores são o que dá detalhe rua a rua. Para valores medidos, a APA tem estações QualAr em Coimbra (sem API pública simples).
- **Pólen fora de época:** no inverno os valores de pólen são quase sempre zero. É normal.
- **RGPD:** guarda números de telemóvel, por isso tem de ter uma política de privacidade, apagar dados quando pedido (botão "Apagar" no painel) e não usar os números para outros fins. O formulário já pede consentimento explícito e regista a data.
- **Estatísticas:** cada navegador recebe um identificador anónimo. Os "visitantes únicos" são, portanto, navegadores únicos.

## Ficheiros

```
lib/app.js           API, base de dados (Turso ou SQLite local), alertas, Stripe, WhatsApp
api/index.js         função serverless da Vercel (usa lib/app.js)
vercel.json          configuração da Vercel: rewrites, cron, cabeçalhos, região
server.js            servidor local (API + ficheiros estáticos + alertas de 5 em 5 min)
public/index.html    app
public/app.js        lógica da app (mapa Leaflet)
public/style.css     estilos
public/admin.html    painel
public/sw.js, manifest.webmanifest, icon*  PWA (instalar no telemóvel)
public/vendor/       Leaflet 1.9.4
```
