import { hex } from './protocolo.js';
import { PALPITES } from '../dados/palpites.js';

const $ = (s) => document.querySelector(s);
const te = new TextEncoder();

// Cada worker é uma "máquina": a página só fala com elas por mensagens.
function maquina(arquivo) {
  const w = new Worker(new URL(arquivo, import.meta.url), { type: 'module' });
  const pendentes = new Map();
  let id = 0;
  w.onmessage = ({ data }) => {
    const p = pendentes.get(data.id);
    pendentes.delete(data.id);
    if (data.erro) p.rej(new Error(data.erro)); else p.res(data.r);
  };
  return (op, msg) => new Promise((res, rej) => {
    const i = ++id;
    pendentes.set(i, { res, rej });
    w.postMessage({ id: i, op, msg });
  });
}
const servidor = maquina('./servidor.js');
const siteFalso = maquina('./servidor.js');
const meuAparelho = maquina('./cliente.js');
const aparelhoNoSiteFalso = maquina('./cliente.js');
const aparelhoDoIntruso = maquina('./cliente.js');

// ---------- utilidades de tela ----------
const partes = (msg) => Object.values(msg).map((v) => (v instanceof Uint8Array ? v : typeof v === 'string' ? te.encode(v) : null)).filter(Boolean);
const tamanho = (msg) => partes(msg).reduce((s, p) => s + p.length, 0);
const amostra = (msg) => {
  const h = partes(msg).map(hex).join('');
  return h.length > 120 ? h.slice(0, 120) + '…' : h;
};
const fmt = (n) => n.toLocaleString('pt-BR');

function linha(lista, lado, texto, msg, extra = '') {
  const li = document.createElement('li');
  li.className = lado;
  const seta = document.createElement('span');
  seta.className = 'seta';
  seta.innerHTML = lado === 'vai' ? '<b>Você</b> → Servidor' : lado === 'vem' ? 'Servidor → <b>Você</b>' : '<b>Seu aparelho</b>';
  const oQue = document.createElement('span');
  oQue.className = 'o-que';
  oQue.textContent = texto;
  li.append(seta, oQue);
  if (msg) {
    const tam = document.createElement('span');
    tam.className = 'tam';
    tam.textContent = `${fmt(tamanho(msg))} bytes`;
    oQue.append(tam);
    const b = document.createElement('span');
    b.className = 'bytes';
    b.textContent = amostra(msg);
    li.append(b);
  }
  if (extra) li.classList.add(extra);
  lista?.append(li);
  return li;
}

// ---------- a conversa de login ----------
// Devolve o resultado e tudo o que passou pela "rede".
async function conversar({ srv, aparelho, usuario, senha, intrusoW, lista }) {
  const rede = [];
  const envia = (msg) => { rede.push(msg); return msg; };

  linha(lista, 'vai', `Sou "${usuario}"`, envia({ usuario }));
  const d = await srv('desafia', { usuario });
  linha(lista, 'vem', 'Sal da conta e um desafio novo', envia({ sal: d.sal, desafio: d.desafio }));

  const pensando = linha(lista, 'eu', 'Embaralhando um enigma novo com a senha', null, 'pensando');
  if (intrusoW) await aparelho('intruso', { usuario, w: intrusoW });
  else await aparelho('novo', { usuario, senha });
  const m3 = await aparelho('inicia', { sal: d.sal, desafio: d.desafio });
  pensando.remove();
  linha(lista, 'vai', 'O enigma: uma chave pós-quântica nova, embaralhada pela senha', envia(m3));

  const m4 = await srv('encapsula', { sessao: d.sessao, mascarada: m3.mascarada });
  linha(lista, 'vem', 'A resposta do enigma e a prova de que conhece o seu cadeado', envia(m4));

  const captura = { usuario, sal: d.sal, desafio: d.desafio, mascarada: m3.mascarada, rede };
  let m5;
  try { m5 = await aparelho('responde', m4); }
  catch {
    linha(lista, 'eu', 'A prova não fechou. Seu aparelho parou aqui.', null, 'falha');
    return { ok: false, motivo: 'prova', captura };
  }
  linha(lista, 'vai', 'Sua assinatura da conversa, lacrada', envia(m5));

  const fim = await srv('confere', { sessao: d.sessao, caixa: m5.caixa });
  if (!fim.ok) {
    linha(lista, 'vem', 'Recusado: a assinatura não confere com o cadeado', null, 'falha');
    return { ok: false, motivo: 'assinatura', captura };
  }
  linha(lista, 'vem', 'Mensagem cifrada com a chave desta sessão', envia(fim));
  const { texto } = await aparelho('abre', { boasVindas: fim.boasVindas });
  return { ok: true, texto, captura };
}

// ---------- estado ----------
let modo = 'criar';
let contas = new Set();
let ultima = null; // { captura, senha }

function trocaAba(m) {
  modo = m;
  $('#aba-criar').setAttribute('aria-selected', m === 'criar');
  $('#aba-entrar').setAttribute('aria-selected', m === 'entrar');
  $('#enviar').textContent = m === 'criar' ? 'Criar conta' : 'Entrar';
  $('#status').textContent = '';
  $('#status').classList.remove('erro');
}
$('#aba-criar').onclick = () => trocaAba('criar');
$('#aba-entrar').onclick = () => trocaAba('entrar');
$('#olho').onclick = () => {
  const s = $('#senha');
  s.type = s.type === 'password' ? 'text' : 'password';
  $('#olho').textContent = s.type === 'password' ? 'mostrar' : 'esconder';
};

function status(texto, erro = false) {
  $('#status').textContent = texto;
  $('#status').classList.toggle('erro', erro);
}

$('#form').onsubmit = async (e) => {
  e.preventDefault();
  const usuario = $('#usuario').value.trim();
  const senha = $('#senha').value;
  if (!usuario) return status('Escolha um nome de usuário.', true);
  if (!senha) return status('Digite uma senha.', true);
  $('#enviar').disabled = true;
  try {
    if (modo === 'criar') await criar(usuario, senha);
    else await entrar(usuario, senha);
  } catch (err) {
    status('Algo deu errado: ' + err.message, true);
  } finally {
    $('#enviar').disabled = false;
  }
};

async function criar(usuario, senha) {
  const lista = $('#conversa');
  lista.replaceChildren();
  lista.hidden = false;
  $('#resultado').hidden = true;
  status('Transformando a senha num cadeado, no seu aparelho…');
  const pensando = linha(lista, 'eu', 'Transformando a senha num cadeado (Argon2id, 64 MiB)', null, 'pensando');
  const reg = await meuAparelho('cadastrar', { usuario, senha });
  pensando.remove();
  linha(lista, 'vai', 'Cadastro: usuário, sal e o cadeado. A senha fica.', reg);
  await servidor('cadastro', reg);
  contas.add(usuario);

  const ficha = $('#ficha-guardado');
  ficha.replaceChildren();
  const item = (rotulo, valor, nota) => {
    const dt = document.createElement('dt'); dt.textContent = rotulo;
    const dd = document.createElement('dd'); dd.textContent = valor;
    if (nota) { const s = document.createElement('small'); s.textContent = nota; dd.append(s); }
    ficha.append(dt, dd);
  };
  item('usuário', usuario);
  item('sal', hex(reg.sal), 'aleatório, só desta conta');
  item('segredo do enigma', hex(reg.w), '32 bytes tirados da senha');
  item('chave de conferir assinatura', hex(reg.vk.subarray(0, 40)) + '…', `${fmt(reg.vk.length)} bytes, pós-quântica`);
  $('#guardado').hidden = false;

  $('#senha').value = '';
  trocaAba('entrar');
  status('Conta criada. Agora entre com a mesma senha. Ou erre de propósito, para ver o que acontece.');
  $('#senha').focus();
}

async function entrar(usuario, senha) {
  const lista = $('#conversa');
  lista.replaceChildren();
  lista.hidden = false;
  $('#guardado').hidden = true;
  status('Conversando com o servidor…');
  const r = await conversar({ srv: servidor, aparelho: meuAparelho, usuario, senha, lista });
  const res = $('#resultado');
  res.hidden = false;
  res.className = 'resultado ' + (r.ok ? 'ok' : 'nao');
  if (r.ok) {
    res.innerHTML = '<span class="grande">Entrou.</span>';
    res.append(`O servidor mandou, cifrado só para você: “${r.texto}”. Em nenhum momento a senha passou pela rede.`);
  } else {
    res.innerHTML = '<span class="grande">Não entrou.</span>';
    res.append(contas.has(usuario)
      ? 'A senha não bate com o cadeado. E repare: mesmo errando, a senha que você digitou não saiu do seu aparelho.'
      : 'Esse usuário não existe, mas o servidor não conta isso: a conversa falha igualzinho a uma senha errada.');
  }
  status('');
  ultima = { captura: r.captura, senha, existe: contas.has(usuario) };
  preparaAtacantes();
}

// ---------- os atacantes ----------
function preparaAtacantes() {
  const c = ultima.captura;
  $('#atacantes-aviso').textContent = `Os atacantes abaixo trabalham em cima da conversa que você acabou de ter, como "${c.usuario}".`;
  $('#espiao-bytes').textContent = fmt(c.rede.reduce((s, m) => s + tamanho(m), 0));
  $('#espiao-msgs').textContent = c.rede.length;
  $('#login-comum').textContent = `POST /login  {"usuario": "${c.usuario}", "senha": "${ultima.senha}"}`;
  for (const id of ['#espiao-saida', '#falso-conversa']) $(id).replaceChildren();
  for (const id of ['#espiao-conclusao', '#intruso-conclusao', '#invasor-conclusao', '#invasor-medidor', '#falso-conversa', '#falso-conclusao']) $(id).hidden = true;
  $('#btn-espiao').disabled = false;
  $('#btn-falso').disabled = false;
  $('#btn-intruso').disabled = !ultima.existe;
  $('#btn-invasor').disabled = !ultima.existe;
}

function conclusao(id, texto, bom) {
  const p = $(id);
  p.textContent = texto;
  p.classList.toggle('bom', !!bom);
  p.hidden = false;
}

function ataque(op, msg, aCada) {
  const w = new Worker(new URL('./atacante.js', import.meta.url), { type: 'module' });
  return new Promise((res) => {
    w.onmessage = ({ data }) => {
      if (data.tipo === 'fim') { w.terminate(); res(data); } else aCada(data);
    };
    w.postMessage({ op, msg });
  });
}

// 1. Espião
$('#btn-espiao').onclick = async () => {
  const b = $('#btn-espiao');
  b.disabled = true;
  const c = ultima.captura;
  const certa = ultima.senha;
  const palpites = [...new Set(['123456', 'senha123', c.usuario + '123', 'flamengo', certa, 'brasil2026'])];
  const saida = $('#espiao-saida');
  saida.replaceChildren();
  $('#espiao-conclusao').hidden = true;
  await ataque('espiao', { palpites, sal: c.sal, desafio: c.desafio, mascarada: c.mascarada }, (d) => {
    const li = document.createElement('li');
    if (d.palpite === certa) li.className = 'certa';
    const p = document.createElement('span'); p.className = 'p';
    p.textContent = d.palpite + (d.palpite === certa ? '  (a certa)' : '');
    const v = document.createElement('span'); v.className = 'v';
    v.textContent = d.valida ? 'parece válida' : 'inválida';
    li.append(p, v);
    saida.append(li);
  });
  conclusao('#espiao-conclusao', 'Todo palpite, inclusive a senha certa (colocada na lista de propósito), desembaralha o enigma numa chave com cara de verdadeira. Para saber qual é a certa, ele precisaria da chave privada, que nunca saiu do seu aparelho. A gravação não serve para nada, nem com um computador quântico.', true);
  b.disabled = false;
};

// 2a. Invasor tenta entrar com o cadeado
$('#btn-intruso').onclick = async () => {
  const b = $('#btn-intruso');
  b.disabled = true;
  const reg = await servidor('copiaDoBanco', { usuario: ultima.captura.usuario });
  const r = await conversar({ srv: servidor, aparelho: aparelhoDoIntruso, usuario: reg.usuario, intrusoW: reg.w, lista: null });
  conclusao('#intruso-conclusao', r.ok
    ? 'Entrou. Isso não devia acontecer.'
    : 'Recusado. Com o cadeado ele consegue até responder o enigma, mas a assinatura final só sai de quem sabe a senha.', !r.ok);
  b.disabled = false;
};

// 2b. Invasor tenta adivinhar a senha a partir do cadeado
$('#btn-invasor').onclick = async () => {
  const b = $('#btn-invasor');
  b.disabled = true;
  const reg = await servidor('copiaDoBanco', { usuario: ultima.captura.usuario });
  $('#invasor-medidor').hidden = false;
  $('#invasor-conclusao').hidden = true;
  let achou = null;
  const fim = await ataque('banco', { palpites: PALPITES, reg }, (d) => {
    $('#invasor-palpite').textContent = d.palpite;
    $('#invasor-n').textContent = fmt(d.n);
    $('#invasor-taxa').textContent = d.porSegundo.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    if (d.achou) achou = d.palpite;
  });
  if (achou) {
    conclusao('#invasor-conclusao', `Achou: "${achou}", no palpite ${fmt(fim.n)}. Senha comum cai mesmo assim: o Enigma protege a senha na rede, mas quem rouba o banco ainda pode adivinhar. O que ele faz é deixar cada palpite caro.`);
  } else {
    const s = fim.segundos.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
    conclusao('#invasor-conclusao', `Não achou nas ${fmt(fim.n)} senhas mais usadas, depois de ${s} segundos. Cada palpite custa 64 MiB de memória e algumas centenas de milissegundos. Num banco com hash rápido, uma placa de vídeo testaria bilhões por segundo.`, true);
  }
  b.disabled = false;
};

// 3. Site falso
$('#btn-falso').onclick = async () => {
  const b = $('#btn-falso');
  b.disabled = true;
  const c = ultima.captura;
  const chute = '123456';
  await siteFalso('chuta', { usuario: c.usuario, palpite: chute });
  const lista = $('#falso-conversa');
  lista.replaceChildren();
  lista.hidden = false;
  $('#falso-conclusao').hidden = true;
  const r = await conversar({ srv: siteFalso, aparelho: aparelhoNoSiteFalso, usuario: c.usuario, senha: ultima.senha, lista });
  conclusao('#falso-conclusao', r.ok
    ? `O site falso acertou, porque a sua senha era "${chute}", o primeiro chute de qualquer golpista. Mesmo assim ele não recebeu a senha: só confirmou o palpite.`
    : `Seu aparelho percebeu que o site não conhece o seu cadeado e parou na hora. O site falso nunca recebeu a senha: ganhou um único palpite ("${chute}") e errou. Para tentar outra, precisaria que você caísse no golpe de novo.`, !r.ok);
  b.disabled = false;
};
