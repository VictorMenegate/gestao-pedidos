import type { Db } from './db.ts'

export { semear } from './semente.ts'

export function criarTabelas(db: Db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS canal (
    id TEXT PRIMARY KEY, nome TEXT NOT NULL,
    comissao_bp INTEGER NOT NULL CHECK (comissao_bp BETWEEN 0 AND 10000), tarifa INTEGER NOT NULL CHECK (tarifa >= 0),
    imposto_bp INTEGER NOT NULL CHECK (imposto_bp BETWEEN 0 AND 10000), meta_bp INTEGER NOT NULL CHECK (meta_bp BETWEEN 0 AND 10000),
    devolve_comissao INTEGER NOT NULL CHECK (devolve_comissao IN (0, 1)), permite_juntar INTEGER NOT NULL CHECK (permite_juntar IN (0, 1)),
    corte_min INTEGER NOT NULL CHECK (corte_min BETWEEN 0 AND 1440), prazo_dias INTEGER NOT NULL CHECK (prazo_dias BETWEEN 0 AND 30),
    cursor TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS produto (
    id INTEGER PRIMARY KEY, sku TEXT NOT NULL UNIQUE, nome TEXT NOT NULL, kit INTEGER NOT NULL DEFAULT 0 CHECK (kit IN (0, 1)),
    preco INTEGER NOT NULL CHECK (preco >= 0), peso INTEGER NOT NULL DEFAULT 0 CHECK (peso >= 0)
  );
  CREATE TABLE IF NOT EXISTS kit_item (
    kit_id INTEGER NOT NULL REFERENCES produto(id), produto_id INTEGER NOT NULL REFERENCES produto(id),
    quantidade INTEGER NOT NULL CHECK (quantidade > 0), PRIMARY KEY (kit_id, produto_id), CHECK (kit_id <> produto_id)
  );
  CREATE TABLE IF NOT EXISTS custo (
    produto_id INTEGER NOT NULL REFERENCES produto(id), desde TEXT NOT NULL, centavos INTEGER NOT NULL CHECK (centavos >= 0),
    PRIMARY KEY (produto_id, desde)
  );
  CREATE TABLE IF NOT EXISTS vinculo (
    canal TEXT NOT NULL REFERENCES canal(id), sku TEXT NOT NULL, produto_id INTEGER NOT NULL REFERENCES produto(id), PRIMARY KEY (canal, sku)
  );
  CREATE TABLE IF NOT EXISTS cliente (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, documento TEXT, email TEXT, telefone TEXT);
  CREATE TABLE IF NOT EXISTS contato (chave TEXT PRIMARY KEY, cliente_id INTEGER NOT NULL REFERENCES cliente(id));
  CREATE INDEX IF NOT EXISTS contato_cliente ON contato(cliente_id);
  CREATE TABLE IF NOT EXISTS grupo (id INTEGER PRIMARY KEY, criado_em TEXT NOT NULL, frete INTEGER NOT NULL CHECK (frete >= 0));
  CREATE TABLE IF NOT EXISTS pedido (
    id INTEGER PRIMARY KEY, canal TEXT NOT NULL REFERENCES canal(id), externo TEXT NOT NULL, cliente_id INTEGER NOT NULL REFERENCES cliente(id),
    status TEXT NOT NULL CHECK (status IN ('aguardando', 'pago', 'separacao', 'enviado', 'entregue', 'cancelado', 'devolvido')),
    criado_em TEXT NOT NULL, pago_em TEXT, enviado_em TEXT, entregue_em TEXT, enviar_ate TEXT, rastreio TEXT,
    cep TEXT NOT NULL, rua TEXT NOT NULL, numero TEXT NOT NULL, cidade TEXT NOT NULL, uf TEXT NOT NULL,
    desconto INTEGER NOT NULL CHECK (desconto >= 0), desconto_canal INTEGER NOT NULL DEFAULT 0 CHECK (desconto_canal >= 0),
    frete_recebido INTEGER NOT NULL CHECK (frete_recebido >= 0), frete_custo INTEGER NOT NULL CHECK (frete_custo >= 0),
    frete_sozinho INTEGER, frete_reverso INTEGER NOT NULL DEFAULT 0 CHECK (frete_reverso >= 0),
    comissao INTEGER NOT NULL CHECK (comissao >= 0), comissao_informada INTEGER NOT NULL CHECK (comissao_informada IN (0, 1)),
    imposto_bp INTEGER NOT NULL, devolve_comissao INTEGER NOT NULL,
    grupo_id INTEGER REFERENCES grupo(id), alerta TEXT, versao INTEGER NOT NULL DEFAULT 1,
    canal_atualizado_em TEXT, original TEXT,
    m_receita INTEGER, m_custo INTEGER, m_comissao INTEGER, m_frete INTEGER, m_imposto INTEGER, m_lucro INTEGER, m_margem_bp INTEGER, pendencia TEXT,
    UNIQUE (canal, externo)
  );
  CREATE INDEX IF NOT EXISTS pedido_criado ON pedido(criado_em);
  CREATE INDEX IF NOT EXISTS pedido_cliente ON pedido(cliente_id, status);
  CREATE INDEX IF NOT EXISTS pedido_prazo ON pedido(status, enviar_ate);
  CREATE TABLE IF NOT EXISTS pedido_item (
    id INTEGER PRIMARY KEY, pedido_id INTEGER NOT NULL REFERENCES pedido(id), produto_id INTEGER REFERENCES produto(id),
    sku TEXT NOT NULL, titulo TEXT NOT NULL, quantidade INTEGER NOT NULL CHECK (quantidade > 0), preco INTEGER NOT NULL CHECK (preco >= 0),
    desconto INTEGER NOT NULL DEFAULT 0 CHECK (desconto >= 0), cancelada INTEGER NOT NULL DEFAULT 0, devolvida INTEGER NOT NULL DEFAULT 0, perdida INTEGER NOT NULL DEFAULT 0,
    CHECK (cancelada >= 0 AND devolvida >= 0 AND cancelada + devolvida <= quantidade AND perdida BETWEEN 0 AND devolvida)
  );
  CREATE INDEX IF NOT EXISTS item_pedido ON pedido_item(pedido_id);
  CREATE TABLE IF NOT EXISTS item_componente (
    item_id INTEGER NOT NULL REFERENCES pedido_item(id), produto_id INTEGER NOT NULL REFERENCES produto(id),
    quantidade INTEGER NOT NULL CHECK (quantidade > 0), preco INTEGER NOT NULL, peso INTEGER NOT NULL, PRIMARY KEY (item_id, produto_id)
  );
  CREATE INDEX IF NOT EXISTS componente_produto ON item_componente(produto_id);
  CREATE TABLE IF NOT EXISTS evento (
    id INTEGER PRIMARY KEY, pedido_id INTEGER NOT NULL REFERENCES pedido(id), em TEXT NOT NULL,
    origem TEXT NOT NULL CHECK (origem IN ('canal', 'equipe', 'sistema')), tipo TEXT NOT NULL, texto TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS evento_pedido ON evento(pedido_id, em);
  CREATE TABLE IF NOT EXISTS nao_duplicado (a INTEGER NOT NULL REFERENCES pedido(id), b INTEGER NOT NULL REFERENCES pedido(id), PRIMARY KEY (a, b), CHECK (a < b));
  CREATE TABLE IF NOT EXISTS remoto (
    canal TEXT NOT NULL REFERENCES canal(id), id TEXT NOT NULL, atualizado_em TEXT NOT NULL, corpo TEXT NOT NULL, modelo TEXT NOT NULL,
    defeito INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (canal, id)
  );
  CREATE INDEX IF NOT EXISTS remoto_ordem ON remoto(canal, atualizado_em, id);
  CREATE TABLE IF NOT EXISTS falha (
    id INTEGER PRIMARY KEY, canal TEXT NOT NULL REFERENCES canal(id), externo TEXT NOT NULL, em TEXT NOT NULL, erro TEXT NOT NULL, corpo TEXT NOT NULL, UNIQUE (canal, externo)
  );
  CREATE TABLE IF NOT EXISTS busca (
    id INTEGER PRIMARY KEY, canal TEXT NOT NULL REFERENCES canal(id), em TEXT NOT NULL,
    novos INTEGER NOT NULL, atualizados INTEGER NOT NULL, iguais INTEGER NOT NULL, falhas INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS busca_canal ON busca(canal, id);`)
}
