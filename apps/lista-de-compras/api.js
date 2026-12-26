// api.js

// Cria as tabelas
export function criarTabelas(sql){
  sql(`CREATE TABLE IF NOT EXISTS itens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    descricao TEXT NOT NULL,
    concluido INTEGER NOT NULL DEFAULT 0,
    criado_em TEXT NOT NULL
  )`);
}

// Função principal da API
export async function api(pedido, sql){
  const { metodo, caminho, busca, corpo } = pedido;
  const res = { status: 404, corpo: null };

  // Rotas
  if (caminho === '/api/itens' && metodo === 'GET'){
    const rows = sql('SELECT * FROM itens ORDER BY id');
    res.status = 200;
    res.corpo = rows;
    return res;
  }

  if (caminho === '/api/itens' && metodo === 'POST'){
    if (!corpo || typeof corpo !== 'object') return { status:400, corpo:{erro:'Corpo inválido'} };
    const { descricao, concluido, criado_em } = corpo;
    if (typeof descricao !== 'string' || descricao.length>200) return { status:400, corpo:{erro:'Descrição inválida'} };
    if (concluido !== 0 && concluido !== 1) return { status:400, corpo:{erro:'Concluido inválido'} };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(criado_em)) return { status:400, corpo:{erro:'Data inválida'} };
    const [row] = sql('INSERT INTO itens (descricao, concluido, criado_em) VALUES (?,?,?) RETURNING *', descricao, concluido, criado_em);
    res.status = 201;
    res.corpo = row;
    return res;
  }

  const idMatch = caminho.match(/^\/api\/itens\/(\d+)$/);
  if (idMatch){
    const id = Number(idMatch[1]);
    if (!Number.isInteger(id)) return { status:404, corpo:{erro:'Id inválido'} };
    if (metodo === 'PUT'){
      if (!corpo || typeof corpo !== 'object') return { status:400, corpo:{erro:'Corpo inválido'} };
      const { concluido } = corpo;
      if (concluido !== 0 && concluido !== 1) return { status:400, corpo:{erro:'Concluido inválido'} };
      const rows = sql('UPDATE itens SET concluido = ? WHERE id = ? RETURNING *', concluido, id);
      if (rows.length===0) return { status:404, corpo:{erro:'Item não encontrado'} };
      res.status = 200;
      res.corpo = rows[0];
      return res;
    }
    if (metodo === 'DELETE'){
      const rows = sql('DELETE FROM itens WHERE id = ? RETURNING *', id);
      if (rows.length===0) return { status:404, corpo:{erro:'Item não encontrado'} };
      res.status = 204;
      res.corpo = '';
      return res;
    }
  }

  return res;
}
