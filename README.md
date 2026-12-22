# Gestão de Pedidos

Pedidos de vários canais num formato só, com a margem real de cada um, a linha do tempo e o aviso de quando o mesmo cliente comprou duas vezes.

![Lista de pedidos: cada barra reparte a receita entre produto, comissão, frete, imposto e lucro](docs/inicio.png)

A loja, os produtos, os canais, as taxas e as pessoas são fictícios. Os canais são simuladores locais: não há integração com nenhum marketplace.

## O que faz

- **Lista com barra de margem**: cada pedido mostra para onde foi a receita. A marca preta é 100% dela; o que passa é prejuízo.
- **Importação** de três canais com formatos diferentes, incremental e repetível. O registro que não fecha vai para uma fila, com o erro e o corpo original.
- **Detalhe**: conta do pedido, lucro por item, kit aberto em produtos, linha do tempo, notas e o dado como veio do canal.
- **Prazo de envio** por canal, com hora de corte, dias úteis e feriados nacionais.
- **Cancelamento e devolução parciais**, com ou sem volta ao estoque.
- **Repetidos**: junta pedidos abertos da mesma pessoa num pacote só, com o frete dividido, e aponta compra dobrada.
- **Produtos** com histórico de custo, kits e ligação de SKU do canal.
- Pedido manual com a margem calculada enquanto se digita, filtros na URL e exportação em CSV.

![Pedidos do mesmo cliente que cabem num pacote e uma possível compra dobrada](docs/repetidos.png)

## Como rodar

Precisa de Node 22.18 ou mais novo e pnpm.

```sh
pnpm install
pnpm build
pnpm start      # http://localhost:3000
```

Para desenvolver, `pnpm dev` abre a interface em http://localhost:5173 com a API na porta 3000. O banco é um arquivo SQLite (`app.db`), criado com dados de exemplo na primeira vez. Em Canais, “Simular vendas” põe pedidos novos nos canais para buscar.

### Demo no navegador

`pnpm build:demo` gera `dist-demo/`, uma página estática em que a mesma API roda dentro do navegador, sobre SQLite em WebAssembly. Recarregar a página volta aos dados de exemplo.

## Decisões técnicas

**Os centavos fecham em todos os níveis.** Desconto, comissão, frete e imposto são do pedido, mas o lucro interessa por item e por produto dentro do kit. Cada valor é dividido pelo maior resto, então a soma dos componentes dá o item e a soma dos itens dá o pedido. Desconto, comissão e frete cobrado vão por valor; o frete pago vai por peso; o kit reparte a receita pelo preço avulso. Um teste confere isso em 400 pedidos sorteados.

**O custo é o do dia da venda.** Cada produto tem um histórico de custos com data. Gravar um custo com data passada recalcula só os pedidos daquele dia em diante e deixa registro na linha do tempo. A composição do kit e as taxas ficam gravadas no pedido, e mudá-las não altera venda antiga. Pedido sem custo conhecido fica fora da soma, em vez de aparecer com lucro inflado.

**Importar de novo não muda nada.** O cursor guarda horário e número do último registro, e avança na mesma transação que grava os pedidos da página. Cada busca relê dez minutos para trás, porque um canal pode publicar com atraso. Registro igual ou mais antigo que o já importado é ignorado. Atraso maior que dez minutos passaria despercebido.

**O canal não manda em tudo.** Ele desconhece a separação e pode estar atrasado, então nunca faz o status andar para trás. Se cancela um pedido que já saiu, o envio não é desfeito: vira alerta. Uma devolução registrada aqui e também informada pelo canal conta uma vez, porque vale o maior dos dois números.

**A mesma pessoa é reconhecida por qualquer contato em comum.** Um canal manda documento, outro só telefone. Quando um pedido traz os dois, os cadastros se unem. O risco é unir duas pessoas que dividem um telefone, e não há tela para desfazer.

O que ele não resolve: os mapeadores só foram testados com dados gerados pelos próprios simuladores; item alterado no canal depois da importação vira falha, sem atualizar o pedido; feriado estadual ou municipal não entra no prazo; o imposto é um percentual único sobre a receita. Não há login: ações aparecem como “Equipe”.

## Estrutura

```
src/core/     regras puras: rateio, margem, prazos, mapeadores, status e clientes
src/server/   esquema, importação, simuladores, consultas e rotas (Hono + SQLite)
src/web/      telas em React; o pedido manual usa a mesma conta da API
src/demo/     adaptador de banco para o navegador
tests/        regras e API
```

## Testes

`pnpm check` roda tipos, testes e build. `CHROMIUM=/caminho/do/chromium pnpm captura` refaz as imagens de `docs/` e falha se houver erro no console ou rolagem lateral.

## Licença

MIT
