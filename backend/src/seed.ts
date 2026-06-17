/**
 * Seed de dados fictícios para demonstração.
 *
 * Cria:
 *  - 1 admin, 1 cliente e 4 prestadores (todos com senha "123456")
 *  - serviços fictícios (aprovados, 1 pendente e 1 rejeitado para o prestador demo)
 *  - endereços, favoritos, carteira com saldo e pedidos em vários status para o cliente
 *
 * É idempotente: rodar várias vezes não duplica registros (usa email/nome como chave).
 *
 * Uso:  npm run seed
 */
import bcrypt from 'bcryptjs';
import { initializeDatabase, getQuery, runQuery } from './db';

const SENHA_PADRAO = '123456';

// ─────────────────────────── helpers idempotentes ───────────────────────────

async function upsertUsuario(
  nome: string,
  email: string,
  role: 'admin' | 'prestador' | 'usuario',
  prestadorStatus: string
) {
  const existente = await getQuery('SELECT * FROM usuarios WHERE email = ?', [email]);
  if (existente) {
    // Garante role/status corretos mesmo se o usuário já existia
    await runQuery('UPDATE usuarios SET role = ?, prestador_status = ? WHERE id = ?', [
      role,
      prestadorStatus,
      existente.id,
    ]);
    return getQuery('SELECT * FROM usuarios WHERE id = ?', [existente.id]);
  }
  const senhaHash = await bcrypt.hash(SENHA_PADRAO, 10);
  const r = await runQuery(
    'INSERT INTO usuarios (nome, email, senha, role, prestador_status) VALUES (?, ?, ?, ?, ?)',
    [nome, email, senhaHash, role, prestadorStatus]
  );
  return getQuery('SELECT * FROM usuarios WHERE id = ?', [r.lastID]);
}

async function upsertPrestador(usuarioId: number, descricao: string) {
  const existente = await getQuery('SELECT * FROM prestadores WHERE usuario_id = ?', [usuarioId]);
  if (existente) return existente;
  const r = await runQuery('INSERT INTO prestadores (usuario_id, descricao) VALUES (?, ?)', [
    usuarioId,
    descricao,
  ]);
  return getQuery('SELECT * FROM prestadores WHERE id = ?', [r.lastID]);
}

async function upsertServico(
  prestadorId: number,
  nome: string,
  descricao: string,
  preco: number,
  status: 'aprovado' | 'pendente' | 'rejeitado',
  motivo: string | null = null
) {
  const existente = await getQuery('SELECT * FROM servicos WHERE prestador_id = ? AND nome = ?', [
    prestadorId,
    nome,
  ]);
  if (existente) return existente;
  const r = await runQuery(
    'INSERT INTO servicos (prestador_id, nome, descricao, preco, status, motivo) VALUES (?, ?, ?, ?, ?, ?)',
    [prestadorId, nome, descricao, preco, status, motivo]
  );
  return getQuery('SELECT * FROM servicos WHERE id = ?', [r.lastID]);
}

async function upsertEndereco(
  usuarioId: number,
  label: string,
  logradouro: string,
  numero: string,
  bairro: string,
  cidade: string,
  estado: string,
  cep: string,
  isPadrao: number
) {
  const existente = await getQuery(
    'SELECT * FROM enderecos WHERE usuario_id = ? AND label = ?',
    [usuarioId, label]
  );
  if (existente) return existente;
  const r = await runQuery(
    `INSERT INTO enderecos (usuario_id, label, logradouro, numero, bairro, cidade, estado, cep, is_padrao)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [usuarioId, label, logradouro, numero, bairro, cidade, estado, cep, isPadrao]
  );
  return getQuery('SELECT * FROM enderecos WHERE id = ?', [r.lastID]);
}

async function upsertFavorito(usuarioId: number, servicoId: number) {
  await runQuery('INSERT OR IGNORE INTO favoritos (usuario_id, servico_id) VALUES (?, ?)', [
    usuarioId,
    servicoId,
  ]);
}

async function upsertPedido(
  servicoId: number,
  contratanteId: number,
  prestadorId: number,
  valor: number,
  mensagem: string,
  status: string,
  enderecoId: number | null,
  timestamps: Partial<Record<'aceito_em' | 'pago_em' | 'concluido_em' | 'expirado_em', string>> = {},
  confirmacoes: { contratante?: number; prestador?: number } = {}
) {
  const existente = await getQuery(
    'SELECT * FROM pedidos WHERE servico_id = ? AND contratante_id = ?',
    [servicoId, contratanteId]
  );
  if (existente) return existente;

  const now = "datetime('now')";
  const r = await runQuery(
    `INSERT INTO pedidos
      (servico_id, contratante_id, prestador_id, valor, mensagem, status, endereco_id, tipo_local,
       confirmado_contratante, confirmado_prestador,
       aceito_em, pago_em, concluido_em, expirado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'endereco_usuario', ?, ?,
             ${timestamps.aceito_em ? now : 'NULL'},
             ${timestamps.pago_em ? now : 'NULL'},
             ${timestamps.concluido_em ? now : 'NULL'},
             ${timestamps.expirado_em ? now : 'NULL'})`,
    [
      servicoId,
      contratanteId,
      prestadorId,
      valor,
      mensagem,
      status,
      enderecoId,
      confirmacoes.contratante ?? 0,
      confirmacoes.prestador ?? 0,
    ]
  );
  return getQuery('SELECT * FROM pedidos WHERE id = ?', [r.lastID]);
}

async function definirSaldoCarteira(usuarioId: number, saldo: number) {
  const carteira = await getQuery('SELECT id FROM carteiras WHERE usuario_id = ?', [usuarioId]);
  let carteiraId: number;
  if (carteira) {
    carteiraId = carteira.id;
    await runQuery('UPDATE carteiras SET saldo = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ?', [
      saldo,
      carteiraId,
    ]);
  } else {
    const r = await runQuery('INSERT INTO carteiras (usuario_id, saldo) VALUES (?, ?)', [
      usuarioId,
      saldo,
    ]);
    carteiraId = r.lastID;
  }
  // Registra uma transação de recarga inicial (apenas uma vez)
  const jaTemTransacao = await getQuery(
    "SELECT id FROM transacoes WHERE carteira_id = ? AND descricao LIKE 'Bônus de boas-vindas%'",
    [carteiraId]
  );
  if (!jaTemTransacao) {
    await runQuery(
      `INSERT INTO transacoes (carteira_id, tipo, valor, descricao) VALUES (?, 'credito', ?, ?)`,
      [carteiraId, saldo, `Bônus de boas-vindas de R$ ${saldo.toFixed(2)}`]
    );
  }
}

// ──────────────────────────────── seed ────────────────────────────────

async function seed() {
  console.log('🌱 Iniciando seed de dados fictícios...\n');

  // ── Admin ──
  await upsertUsuario('Administrador Upserv', 'admin@upserv.com', 'admin', 'nenhum');

  // ── Cliente (perfil de usuário) ──
  const cliente = await upsertUsuario('Pedro Almeida', 'cliente@upserv.com', 'usuario', 'nenhum');

  // ── Prestadores + serviços (perfil de prestador) ──
  const prestadoresSeed = [
    {
      nome: 'João Silva',
      email: 'joao@upserv.com',
      descricao: 'Eletricista com 10 anos de experiência em instalações e reparos residenciais.',
      servicos: [
        { nome: 'Instalação de ar-condicionado split', desc: 'Instalação completa de split até 12.000 BTUs, com suporte e vácuo.', preco: 450, status: 'aprovado' as const },
        { nome: 'Reparo elétrico residencial', desc: 'Diagnóstico e conserto de tomadas, disjuntores e fiação.', preco: 180, status: 'aprovado' as const },
        { nome: 'Instalação de chuveiro elétrico', desc: 'Troca e instalação de chuveiro com revisão da fiação.', preco: 120, status: 'aprovado' as const },
        { nome: 'Montagem de móveis', desc: 'Montagem de guarda-roupas, estantes e racks.', preco: 100, status: 'pendente' as const },
        { nome: 'Instalação de câmeras de segurança', desc: 'Kit com 4 câmeras e configuração de app.', preco: 600, status: 'rejeitado' as const, motivo: 'Faltam informações sobre garantia e marca dos equipamentos.' },
      ],
    },
    {
      nome: 'Maria Souza',
      email: 'maria@upserv.com',
      descricao: 'Diarista profissional, atendimento caprichado e produtos próprios.',
      servicos: [
        { nome: 'Faxina completa residencial', desc: 'Limpeza geral de casa ou apartamento de até 3 quartos.', preco: 200, status: 'aprovado' as const },
        { nome: 'Limpeza pós-obra', desc: 'Remoção de respingos de tinta, cimento e poeira fina.', preco: 350, status: 'aprovado' as const },
      ],
    },
    {
      nome: 'Carlos Pereira',
      email: 'carlos@upserv.com',
      descricao: 'Encanador 24h para emergências e reparos hidráulicos.',
      servicos: [
        { nome: 'Conserto de vazamento', desc: 'Localização e reparo de vazamentos em tubulações.', preco: 150, status: 'aprovado' as const },
        { nome: 'Desentupimento de pia', desc: 'Desentupimento de pias, ralos e vasos sanitários.', preco: 130, status: 'aprovado' as const },
      ],
    },
    {
      nome: 'Ana Costa',
      email: 'ana@upserv.com',
      descricao: 'Manicure e cabeleireira com atendimento a domicílio.',
      servicos: [
        { nome: 'Manicure e pedicure a domicílio', desc: 'Mãos e pés com esmaltação em gel inclusa.', preco: 90, status: 'aprovado' as const },
        { nome: 'Corte de cabelo masculino', desc: 'Corte na tesoura ou máquina, com acabamento.', preco: 50, status: 'aprovado' as const },
      ],
    },
  ];

  const servicosCriados: Record<string, { servico: any; prestadorId: number }> = {};

  for (const p of prestadoresSeed) {
    const usuario = await upsertUsuario(p.nome, p.email, 'prestador', 'aprovado');
    const prestador = await upsertPrestador(usuario.id, p.descricao);
    for (const s of p.servicos) {
      const servico = await upsertServico(
        prestador.id,
        s.nome,
        s.desc,
        s.preco,
        s.status,
        (s as any).motivo ?? null
      );
      servicosCriados[s.nome] = { servico, prestadorId: prestador.id };
    }
  }

  // ── Endereços do cliente ──
  const casa = await upsertEndereco(cliente.id, 'Casa', 'Rua das Flores', '123', 'Jardim Primavera', 'São Paulo', 'SP', '01234-000', 1);
  await upsertEndereco(cliente.id, 'Trabalho', 'Av. Paulista', '1000', 'Bela Vista', 'São Paulo', 'SP', '01310-100', 0);

  // ── Carteira do cliente ──
  await definirSaldoCarteira(cliente.id, 650);

  // ── Favoritos do cliente ──
  for (const nome of ['Faxina completa residencial', 'Conserto de vazamento', 'Instalação de ar-condicionado split']) {
    const ref = servicosCriados[nome];
    if (ref) await upsertFavorito(cliente.id, ref.servico.id);
  }

  // ── Pedidos do cliente (vários status) ──
  const reparo = servicosCriados['Reparo elétrico residencial'];
  const faxina = servicosCriados['Faxina completa residencial'];
  const vazamento = servicosCriados['Conserto de vazamento'];
  const manicure = servicosCriados['Manicure e pedicure a domicílio'];

  if (reparo)
    await upsertPedido(reparo.servico.id, cliente.id, reparo.prestadorId, reparo.servico.preco,
      'Tomada da cozinha não funciona, pode ser hoje?', 'pendente', casa.id);

  if (faxina)
    await upsertPedido(faxina.servico.id, cliente.id, faxina.prestadorId, faxina.servico.preco,
      'Apartamento de 2 quartos.', 'aceito', casa.id, { aceito_em: 'now' });

  if (vazamento)
    await upsertPedido(vazamento.servico.id, cliente.id, vazamento.prestadorId, vazamento.servico.preco,
      'Vazamento embaixo da pia.', 'em_andamento', casa.id, { aceito_em: 'now', pago_em: 'now' });

  if (manicure)
    await upsertPedido(manicure.servico.id, cliente.id, manicure.prestadorId, manicure.servico.preco,
      'Atendimento concluído, obrigado!', 'expirado', casa.id,
      { aceito_em: 'now', pago_em: 'now', concluido_em: 'now', expirado_em: 'now' },
      { contratante: 1, prestador: 1 });

  console.log('✅ Seed concluído!\n');
  console.log('Contas criadas (senha de todas: "123456"):');
  console.log('  • Admin .......... admin@upserv.com');
  console.log('  • Cliente ........ cliente@upserv.com   (pedidos, favoritos, endereços, carteira)');
  console.log('  • Prestador demo . joao@upserv.com      (serviços aprovados, 1 pendente, 1 rejeitado)');
  console.log('  • Prestadores .... maria@upserv.com, carlos@upserv.com, ana@upserv.com');
}

// initializeDatabase() cria as tabelas/colunas na mesma conexão; as queries do seed
// são enfileiradas depois delas. Damos um pequeno tempo para o serialize concluir.
initializeDatabase();
setTimeout(() => {
  seed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('❌ Erro no seed:', err);
      process.exit(1);
    });
}, 500);
