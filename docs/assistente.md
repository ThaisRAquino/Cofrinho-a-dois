# Assistente (API)

Um assistente pode consultar o resumo do mês e lançar gastos e entradas usando uma **chave de acesso**.

## Como criar a chave
No app: **Perfil > Assistente > Conectar assistente**. É preciso digitar a senha. A chave aparece **uma única vez**: guarde só na configuração segura do assistente (nunca em código, chat ou e-mail). Ao criar, a dona da conta recebe aviso de segurança no celular e por e-mail. Para cortar o acesso: **Revogar**.

## Como usar
Todas as chamadas vão para o endereço do app, com os cabeçalhos:

```
Authorization: Bearer <chave>
Idempotency-Key: <um id único por pedido>   (obrigatório em POST)
Content-Type: application/json
```

Repetir um POST com a mesma `Idempotency-Key` não cria nada em dobro: devolve a mesma resposta.
Limite: 60 pedidos por minuto por chave.

| Ação | Chamada |
| --- | --- |
| Conferir a conexão | `GET /api/assistant/me` |
| Resumo do mês | `GET /api/dashboard?month=AAAA-MM` |
| Contas do mês | `GET /api/bills?month=AAAA-MM` |
| Marcar conta como paga | `POST /api/bills/{id}/months/{AAAA-MM}/pay` `{}` |
| Metas | `GET /api/goals` |
| Marcar quadradinho | `POST /api/goals/{id}/marks` `{"index": 0}` |
| Comentar na meta | `POST /api/goals/{id}/comments` `{"text": "..."}` |
| Cartões e fatura | `GET /api/cards?month=AAAA-MM` |
| Parcelas | `GET /api/purchases` |
| Gastos | `GET /api/expenses?month=AAAA-MM` |
| Lançar gasto | `POST /api/expenses` `{"description":"Mercado","amountCents":12345,"paymentMethod":"pix","category":"mercado"}` |
| Lançar gasto no crédito | idem, com `"paymentMethod":"credito","cardId":"...","installments":3` |
| Entradas | `GET /api/incomes?month=AAAA-MM` |
| Lançar entrada | `POST /api/incomes` `{"description":"Freela","amountCents":50000}` |
| Lembretes | `GET /api/reminders` |

Valores sempre em **centavos** (R$ 123,45 = 12345). Formas de pagamento: `pix`, `debito`, `credito`, `dinheiro`, `boleto`, `debito_automatico`, `transferencia`.

## O que a chave NÃO pode
Apagar qualquer coisa, mudar senha, login, perfil, chaves, backup ou configurações. Qualquer outra rota responde 403.
