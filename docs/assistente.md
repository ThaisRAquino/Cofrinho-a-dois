# Assistente (API do Cofrinho a Dois)

O assistente consulta e **cadastra** informações por você (contas, cartões, carnês, parcelamentos, gastos, entradas, metas, lembretes). Ele **nunca apaga** nada.

## Chave
Crie em **Perfil > Assistente** (pede a senha; a chave aparece uma vez). Guarde só no campo seguro de chaves do assistente. Revogue a qualquer momento.

## Regras de toda chamada
- Endereço: `https://cofrinho-a-dois-production.up.railway.app`
- Cabeçalhos: `Authorization: Bearer <chave>` e `Content-Type: application/json`
- Todo `POST`/`PATCH` precisa de `Idempotency-Key: <id único>` (repetir o mesmo id devolve a mesma resposta, sem duplicar).
- Valores em **centavos** (R$ 14,90 = `1490`). Meses `AAAA-MM`, datas `AAAA-MM-DD`.
- Limite: 60 pedidos por minuto. Importação em lote: até 100 itens por pedido.
- Erros vêm em português, com o campo: `{"error": {"message": "dueDay: Dia de 1 a 31.", "details": [{"field": "dueDay", ...}]}}`.
- `owner` (contas e cartões): `"eu"` (só da dona da chave), `"casal"` (dos dois) ou `"parceiro"` (da outra pessoa; sempre fica visível aos dois).
- Cadastro repetido não duplica: devolve o item existente com `"jaExistia": true`.

## Consultar
| O quê | Chamada |
| --- | --- |
| Conferir conexão e permissões | `GET /api/assistant/me` |
| Resumo de um mês (balanço, comparação com o mês anterior, previsão 12 meses) | `GET /api/dashboard?month=2027-01` |
| Conferir se os cálculos do mês batem (`ok` e `checks[]` com `expectedCents` × `shownCents`) | `GET /api/check?month=2027-01` |
| Assinaturas do mês (valor, próxima cobrança, totais por pessoa e por cartão) | `GET /api/subscriptions?month=2027-01` |
| Gastos de um período (assinaturas vêm à parte, só como aviso; totais Pix/débito × crédito × outros sem elas) | `GET /api/expenses?from=2026-12-01&to=2026-12-19` |
| Previsão das faturas mês a mês (parcelas × à vista no crédito, por cartão, o que termina e quanto libera) | `GET /api/forecast?month=2027-01&months=12` |
| Contas do mês | `GET /api/bills?month=2027-01` |
| Cartões/carnês e faturas do mês | `GET /api/cards?month=2027-01` |
| Parcelamentos (situação no mês) | `GET /api/purchases?month=2027-01` |
| Gastos / entradas do mês | `GET /api/expenses?month=2027-01` / `GET /api/incomes?month=2027-01` |
| Metas / lembretes | `GET /api/goals` / `GET /api/reminders` |

## Balanço (dentro de `GET /api/dashboard`)
- `balance.fixas`: `totalCents`, `paidCents`, `pendingCents`, `overdueCents` (contas fixas).
- `balance.cartoes`: o mesmo para as contas de cartão em Contas.
- `balance.avulsos.totalCents`: gastos fora do crédito. `balance.totalCents`: total do mês, sem contar nada duas vezes.
- `balance.byScope`: `meuCents` (só meu, com cadeado) e `casalCents`.
- `vsPrevious`: `totalCents` do mês anterior, `diffCents` e `diffPct`.
- `forecast[]`: por mês, `parcelasCents`, `avulsosCents`, `totalCents`, `byCard[]`, `ending[]` (o que termina) e `freesCents` (quanto libera por mês a partir do mês seguinte).
- `credit`: cartão de crédito. `thisMonthCents` e `thisMonthPaidCents` (fatura deste mês, pelo valor em Contas), `nextMonthCents` (já lançado para a fatura do mês que vem) e `cards[]` com `thisMonth` (`billCents`, `paid`, `dueDate`, `launchedCents`) e `nextMonth` (`launchedCents`, `parcelasCents`, `avulsosCents`, `assinaturasCents`, `items[]` com `description`, `number`/`of`, `amountCents`, `source` e `duplicate`). A conta do cartão em Contas acompanha sozinha a fatura aberta; `PATCH /api/bills/{id}/months/{AAAA-MM}` com `auto: true` volta ao automático.

## Cadastrar
**Conta fixa** `POST /api/bills`
```json
{"description":"Spotify","amountCents":1490,"dueDay":20,"category":"assinaturas","owner":"casal","recurrence":"mensal","startMonth":"2026-12","notes":"plano família"}
```
Opcionais: `endMonth` (último mês), `paymentMethod` (`pix`, `boleto`, `debito`, `debito_automatico`, `credito`, `dinheiro`, `transferencia`), `remindDaysBefore` (0–15).

Conta que paga uma fatura ou carnê: use o **mesmo nome** do cartão/carnê (liga sozinho) ou mande `"cardId":"<id do cartão>"`. Pagar a conta dá baixa na fatura do mês e as parcelas diminuem sozinhas; não conta em dobro.

**Assinatura mensal** `POST /api/subscriptions`
```json
{"name":"Netflix","amountCents":5590,"chargeDay":5,"paymentMethod":"credito","cardId":"<id do cartão>","category":"assinaturas","shared":true}
```
Repete todo mês. Valor diferente só num mês: `PUT /api/subscriptions/{id}/months/2027-01` com `{"amountCents":5990}`. Pausar, voltar ou cancelar: `POST /api/subscriptions/{id}/pause`, `/resume` ou `/cancel` (nada do histórico é apagado). Assinatura é **só aviso**: não soma em nenhum total (fatura, previsão, saídas, saldo, Gastos). A cobrança real entra pela fatura do cartão — lance-a como gasto no crédito quando vier no extrato.

**Adiantar ou quitar parcelas** `POST /api/purchases/{id}/prepay` com `{"count":1}` (adianta as últimas), `{"all":true}` (quita) ou `{"count":-1}` (desfaz). A resposta traz `freedCents`, quanto saiu das próximas faturas.

**Parcelado (jeito mais simples)** `POST /api/parcelados`
```json
{"kind":"cartao","description":"Geladeira","cardName":"Nubank","installmentCents":25000,"installments":10,"currentInstallment":8}
{"kind":"carne","description":"Armário da cozinha","installmentCents":18000,"installments":12,"currentInstallment":5,"dueDay":15,"shared":true}
```
`kind`: `cartao`, `carne` ou `boleto`. Cartão não tem vencimento aqui (a conta do cartão fica em Contas, com o mesmo nome). Carnê/boleto precisa de `dueDay` e já cria a conta fixa em Contas (ou liga na que tem o mesmo nome). Pagar a conta em Contas baixa a parcela; a resposta do pagamento traz `parcelas` com a parcela paga e a próxima.

**Cartão, carnê ou cartão de outra pessoa** `POST /api/cards`
```json
{"name":"Nubank","kind":"cartao","owner":"eu","closingDay":3,"dueDay":10,"limitCents":500000}
{"name":"Carnê do armário","kind":"carne","owner":"casal","dueDay":15}
{"name":"Cartão da tia","kind":"terceiro","owner":"parceiro","closingDay":25,"dueDay":5}
```

**Parcelamento** `POST /api/purchases`
```json
{"description":"Geladeira","cardId":"<id do cartão>","installmentAmountCents":25000,"totalInstallments":10,"currentInstallment":4,"category":"moradia"}
```
Para dizer quando começou, use **um** destes:
- `currentInstallment` = número da parcela que vem na fatura **deste mês** (ou na fatura de `invoiceMonth`, se informado);
- `firstInvoiceMonth` = mês da fatura da **parcela 1** (tem prioridade).

O sistema calcula total, última fatura e quanto falta (`lastMonth`, `monthsLeft`, `remainingCents`).

**Gasto** `POST /api/expenses`
```json
{"description":"Mercado","amountCents":35090,"date":"2026-12-19","paymentMethod":"pix","category":"mercado","shared":true}
```
No crédito: `"paymentMethod":"credito","cardId":"<id>","installments":3` (entra só pela fatura, nunca em dobro). De quem é (fora do crédito): `"owner":"eu"` (padrão), `"parceiro"` ou `"casal"`; no crédito segue o cartão.

**Entrada** `POST /api/incomes` → `{"description":"Salário","amountCents":400000,"date":"2026-12-05","recurring":true,"shared":true}` — de quem é: `"owner":"eu"` (padrão), `"parceiro"` (conta no total dele e fica visível para os dois) ou `"casal"`. Para corrigir o dono de entradas já lançadas: `POST /api/incomes/owner` com `{"ids":[...],"owner":"parceiro"}` (ou `PATCH /api/incomes/{id}` com `"owner":"parceiro"`).

**Meta** `POST /api/goals` → `{"name":"Viagem","targetCents":300000,"squares":30,"mode":"igual","shared":true}`
**Lembrete** `POST /api/reminders` → `{"title":"Guardar dinheiro","days":[5,20],"hour":9,"shared":true}`

## Importar em lote
`POST /api/bills/import` e `POST /api/purchases/import` com `{"items":[ ...mesmos campos acima... ]}`. Cada item é tratado sozinho:
```json
{"total":3,"criados":1,"jaExistiam":1,"comErro":1,
 "resultados":[{"index":0,"ok":true,"jaExistia":false,"item":{...}},
               {"index":1,"ok":true,"jaExistia":true,"item":{...}},
               {"index":2,"ok":false,"erro":"dueDay: Dia de 1 a 31."}]}
```

## Corrigir (sem apagar)
`PATCH` com o `version` atual do item (vem nas consultas):
- `PATCH /api/bills/{id}` `{"amountCents":1400,"version":1}` · valor só de um mês: `PATCH /api/bills/{id}/months/2026-12` `{"amountCents":1400,"version":1}`
- `PATCH /api/cards/{id}`, `/api/purchases/{id}`, `/api/expenses/{id}`, `/api/incomes/{id}`, `/api/goals/{id}`
- Marcar conta paga: `POST /api/bills/{id}/months/2026-12/pay` `{}` · Quadradinho: `POST /api/goals/{id}/marks` `{"index":0}`

## Proibido para o assistente
Apagar qualquer coisa; mexer em senha, login, perfil, chaves, backup ou configurações; ver ou mexer em itens individuais da outra pessoa. Tudo o que ele faz aparece em **Perfil > Atualizações do sistema > Só do assistente**, com data, para conferir e desfazer.
