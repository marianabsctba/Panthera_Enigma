// Testes do protocolo: node ferramentas/testar.js
import assert from 'node:assert/strict';
import { ml_kem768, ml_dsa65, randomBytes } from '../js/vendor/noble.js';
import {
  cadastrar, Cliente, ClienteIntruso, Servidor, mascarar, desmascarar, codificaT, decodificaT,
  pareceChaveValida, testaPalpiteNoBanco, testaPalpiteDoEspiao, derivaDaSemente, semente, hex,
} from '../js/protocolo.js';

let falhas = 0;
async function caso(nome, f) {
  const t = performance.now();
  try { await f(); console.log(`ok   ${nome} (${Math.round(performance.now() - t)} ms)`); }
  catch (e) { falhas++; console.log(`FALHOU ${nome}\n     ${e.stack}`); }
}

function login(servidor, usuario, senha) {
  const cli = new Cliente(usuario, senha);
  const d = servidor.desafia({ usuario });
  const m3 = cli.inicia(d.msg);
  const m4 = servidor.encapsula(d.estado, m3);
  const m5 = cli.responde(m4);
  const fim = servidor.confere(d.estado, m5);
  return { fim, cli };
}

const srv = new Servidor();
srv.guarda(cadastrar('ana', 'girassol-azul-77'));

await caso('codificação de t ida e volta', () => {
  const { publicKey } = ml_kem768.keygen();
  assert.deepEqual(codificaT(decodificaT(publicKey.subarray(0, 1152))), publicKey.subarray(0, 1152));
});

await caso('máscara ida e volta', () => {
  const { publicKey } = ml_kem768.keygen();
  const w = randomBytes(32), desafio = randomBytes(32);
  const m = mascarar(publicKey, w, desafio);
  assert.notDeepEqual(m, publicKey);
  assert.deepEqual(desmascarar(m, w, desafio), publicKey);
});

await caso('login com a senha certa', () => {
  const { fim, cli } = login(srv, 'ana', 'girassol-azul-77');
  assert.equal(fim.ok, true);
  assert.equal(cli.abre(fim), 'Que bom te ver de novo');
});

await caso('senha errada: o cliente percebe e para', () => {
  assert.throws(() => login(srv, 'ana', 'girassol-azul-78'), /servidor-nao-conhece-a-senha/);
});

await caso('usuário inexistente falha igual à senha errada', () => {
  assert.throws(() => login(srv, 'bia', 'qualquer'), /servidor-nao-conhece-a-senha/);
  const a = srv.desafia({ usuario: 'bia' }).msg.sal, b = srv.desafia({ usuario: 'bia' }).msg.sal;
  assert.deepEqual(a, b); // sal falso estável
});

await caso('banco vazado: com w mas sem a senha, o servidor recusa', () => {
  const reg = srv.banco.get('ana');
  const d = srv.desafia({ usuario: 'ana' });
  const intruso = new ClienteIntruso('ana', reg.w); // tem w, não tem a chave de assinatura
  const m4 = srv.encapsula(d.estado, intruso.inicia(d.msg));
  const m5 = intruso.responde(m4); // a etiqueta fecha, porque ele tem w
  assert.equal(srv.confere(d.estado, m5).ok, false);
});

await caso('servidor falso (sem w) é desmascarado pelo cliente', () => {
  const falso = new Servidor();
  falso.guarda({ usuario: 'ana', sal: srv.banco.get('ana').sal, w: randomBytes(32), vk: new Uint8Array(1952) });
  assert.throws(() => login(falso, 'ana', 'girassol-azul-77'), /servidor-nao-conhece-a-senha/);
});

await caso('assinatura adulterada é recusada', () => {
  const cli = new Cliente('ana', 'girassol-azul-77');
  const d = srv.desafia({ usuario: 'ana' });
  const m4 = srv.encapsula(d.estado, cli.inicia(d.msg));
  const m5 = cli.responde(m4);
  m5.caixa[10] ^= 1;
  assert.equal(srv.confere(d.estado, m5).ok, false);
});

await caso('espião: todo palpite, até o certo, dá chave com cara de válida', () => {
  const cli = new Cliente('ana', 'girassol-azul-77');
  const d = srv.desafia({ usuario: 'ana' });
  const { mascarada } = cli.inicia(d.msg);
  for (const p of ['123456', 'senha', 'girassol-azul-77']) {
    assert.equal(testaPalpiteDoEspiao(p, d.msg.sal, d.msg.desafio, mascarada).valida, true);
  }
  // e uma chave qualquer embaralhada também
  assert.equal(pareceChaveValida(desmascarar(mascarada, randomBytes(32), d.msg.desafio)), true);
});

await caso('invasor do banco acha a senha só se acertar o palpite', () => {
  const reg = srv.banco.get('ana');
  assert.equal(testaPalpiteNoBanco('123456', reg), false);
  assert.equal(testaPalpiteNoBanco('girassol-azul-77', reg), true);
});

await caso('a senha não aparece em nenhuma mensagem', () => {
  const senha = 'girassol-azul-77';
  const cli = new Cliente('ana', senha);
  const d = srv.desafia({ usuario: 'ana' });
  const m3 = cli.inicia(d.msg);
  const m4 = srv.encapsula(d.estado, m3);
  const m5 = cli.responde(m4);
  const tudo = [d.msg.sal, d.msg.desafio, m3.mascarada, m4.cifrado, m4.etiqueta, m5.caixa].map(hex).join('');
  assert.equal(tudo.includes(hex(new TextEncoder().encode(senha))), false);
  const { w } = derivaDaSemente(semente(senha, d.msg.sal));
  assert.equal(tudo.includes(hex(w)), false);
  assert.equal(ml_dsa65.lengths.signature, 3309);
});

console.log(falhas ? `\n${falhas} falha(s)` : '\ntudo certo');
process.exit(falhas ? 1 : 0);
