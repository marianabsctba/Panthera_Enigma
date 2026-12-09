// Protocolo do Panthera Enigma: login em que a senha nunca sai do aparelho.
//
// Desenho (experimental, para estudo, sem auditoria):
//   * Cadastro: o cliente roda Argon2id(senha, sal) e tira dali duas coisas:
//       w  = segredo usado no aperto de mão (o servidor guarda);
//       vk = chave pública ML-DSA-65 cuja chave privada só a senha refaz (o servidor guarda).
//   * Login (PAKE baseado em KEM, na linha do CAKE/OCAKE, com a chave mascarada):
//       1. cliente -> servidor: usuário
//       2. servidor -> cliente: sal, desafio (aleatório)
//       3. cliente gera um par ML-KEM-768 novo e manda a chave pública MASCARADA por w:
//          cada coeficiente de t recebe + mascara(w) mod q. Como t já parece aleatório,
//          desmascarar com qualquer palpite dá uma chave que parece válida.
//       4. servidor desmascara com w, encapsula um segredo K e devolve o cifrado e uma etiqueta
//          que só fecha se os dois conhecem w.
//       5. cliente abre K, confere a etiqueta, assina a conversa com ML-DSA e manda a assinatura
//          cifrada (cifrada para que um espião não consiga testar palpites contra ela).
//       6. servidor confere a assinatura com vk. Quem roubou o banco tem w, mas não a chave de
//          assinatura: ainda precisa quebrar a senha, um Argon2id por palpite.

import { ml_kem768, ml_dsa65, argon2id, hkdf, hmac, sha256, sha3_256, shake256, gcm, randomBytes } from './vendor/noble.js';

export const ARGON2 = { t: 3, m: 65536, p: 1, dkLen: 32 }; // RFC 9106, segunda recomendação (64 MiB)
const Q = 3329;
const K = 3; // ML-KEM-768
const N = 256;
const TAM_T = 384 * K; // bytes de t na chave pública
const te = new TextEncoder();

// ---------- utilidades ----------
export const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const deHex = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
export const iguais = (a, b) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
};
const junta = (...partes) => {
  const total = partes.reduce((s, p) => s + p.length, 0);
  const r = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { r.set(p, o); o += p.length; }
  return r;
};
// Concatenação sem ambiguidade: cada parte com o tamanho na frente.
const comTamanho = (...partes) => junta(...partes.flatMap((p) => {
  const n = new Uint8Array(4);
  new DataView(n.buffer).setUint32(0, p.length);
  return [n, p];
}));
const rotulo = (s) => te.encode('PantheraEnigma/v1/' + s);

// ---------- codificação de t (12 bits por coeficiente, FIPS 203 ByteEncode12) ----------
export function decodificaT(bytes) {
  const t = new Uint16Array(K * N);
  for (let i = 0, j = 0; i < TAM_T; i += 3, j += 2) {
    t[j] = bytes[i] | ((bytes[i + 1] & 0x0f) << 8);
    t[j + 1] = (bytes[i + 1] >> 4) | (bytes[i + 2] << 4);
  }
  return t;
}
export function codificaT(t) {
  const b = new Uint8Array(TAM_T);
  for (let i = 0, j = 0; i < TAM_T; i += 3, j += 2) {
    b[i] = t[j] & 0xff;
    b[i + 1] = (t[j] >> 8) | ((t[j + 1] & 0x0f) << 4);
    b[i + 2] = t[j + 1] >> 4;
  }
  return b;
}

// Máscara em Z_q, tirada por amostragem com rejeição (como o SampleNTT) de SHAKE256(w, desafio, rho).
export function mascara(w, desafio, rho) {
  const m = new Uint16Array(K * N);
  const xof = shake256.create({}).update(comTamanho(rotulo('mascara'), w, desafio, rho));
  let n = 0;
  while (n < m.length) {
    const bloco = xof.xof(504);
    for (let i = 0; i + 2 < bloco.length && n < m.length; i += 3) {
      const d1 = bloco[i] | ((bloco[i + 1] & 0x0f) << 8);
      const d2 = (bloco[i + 1] >> 4) | (bloco[i + 2] << 4);
      if (d1 < Q) m[n++] = d1;
      if (d2 < Q && n < m.length) m[n++] = d2;
    }
  }
  return m;
}

export function mascarar(chavePublica, w, desafio) {
  const rho = chavePublica.slice(TAM_T);
  const t = decodificaT(chavePublica.subarray(0, TAM_T));
  const m = mascara(w, desafio, rho);
  for (let i = 0; i < t.length; i++) t[i] = (t[i] + m[i]) % Q;
  return junta(codificaT(t), rho);
}

export function desmascarar(mascarada, w, desafio) {
  if (mascarada.length !== TAM_T + 32) throw new Error('tamanho errado');
  const rho = mascarada.slice(TAM_T);
  const t = decodificaT(mascarada.subarray(0, TAM_T));
  const m = mascara(w, desafio, rho);
  for (let i = 0; i < t.length; i++) {
    if (t[i] >= Q) throw new Error('coeficiente fora de Z_q');
    t[i] = (t[i] + Q - m[i]) % Q;
  }
  return junta(codificaT(t), rho);
}

// Uma chave ML-KEM bem formada tem todos os coeficientes de t abaixo de q.
export function pareceChaveValida(chave) {
  const t = decodificaT(chave.subarray(0, TAM_T));
  return t.every((c) => c < Q);
}

// ---------- derivações ----------
export function semente(senha, sal) {
  return argon2id(te.encode(senha.normalize('NFC')), sal, ARGON2);
}
export function derivaDaSemente(s) {
  const w = hkdf(sha256, s, undefined, rotulo('w'), 32);
  const semAssinatura = hkdf(sha256, s, undefined, rotulo('assinatura'), 32);
  return { w, semAssinatura };
}

function transcricao(usuario, sal, desafio, mascarada, cifrado) {
  return sha3_256(comTamanho(rotulo('transcricao'), te.encode(usuario), sal, desafio, mascarada, cifrado));
}
function chaves(segredo, w, tr) {
  const k = hkdf(sha256, junta(segredo, w), tr, rotulo('chaves'), 96);
  return { servidor: k.slice(0, 32), cliente: k.slice(32, 64), sessao: k.slice(64, 96) };
}
const nonceZero = () => new Uint8Array(12); // cada chave é usada uma única vez

// ---------- cadastro ----------
// Roda no cliente. O que vai para o servidor: usuário, sal, w e vk. A senha fica.
export function cadastrar(usuario, senha, sal = randomBytes(16)) {
  const { w, semAssinatura } = derivaDaSemente(semente(senha, sal));
  const vk = ml_dsa65.keygen(semAssinatura).publicKey;
  return { usuario, sal, w, vk };
}

// ---------- cliente ----------
export class Cliente {
  constructor(usuario, senha) { this.usuario = usuario; this.senha = senha; }

  // passo 3: recebe sal e desafio, devolve a chave pública mascarada
  inicia({ sal, desafio }) {
    const s = semente(this.senha, sal);
    this.senha = null; // daqui em diante só a semente importa
    Object.assign(this, derivaDaSemente(s));
    return this.mascara({ sal, desafio });
  }

  mascara({ sal, desafio }) {
    this.sal = sal; this.desafio = desafio;
    const par = ml_kem768.keygen();
    this.sk = par.secretKey;
    this.mascarada = mascarar(par.publicKey, this.w, desafio);
    return { mascarada: this.mascarada };
  }

  // passo 5: confere o servidor e prova a posse da senha
  responde({ cifrado, etiqueta }) {
    const segredo = ml_kem768.decapsulate(cifrado, this.sk);
    const tr = transcricao(this.usuario, this.sal, this.desafio, this.mascarada, cifrado);
    const k = chaves(segredo, this.w, tr);
    if (!iguais(hmac(sha256, k.servidor, junta(rotulo('servidor'), tr)), etiqueta)) {
      throw new Error('servidor-nao-conhece-a-senha');
    }
    const assinatura = ml_dsa65.sign(tr, ml_dsa65.keygen(this.semAssinatura).secretKey);
    const caixa = gcm(k.cliente, nonceZero(), tr).encrypt(assinatura);
    this.sessao = k.sessao;
    return { caixa };
  }

  abre({ boasVindas }) {
    return new TextDecoder().decode(gcm(this.sessao, nonceZero(), rotulo('boas-vindas')).decrypt(boasVindas));
  }
}

// Quem roubou o banco: tem w e consegue fechar o aperto de mão, mas não refaz a chave de assinatura.
export class ClienteIntruso extends Cliente {
  constructor(usuario, w) { super(usuario, null); this.w = w; this.semAssinatura = randomBytes(32); }
  inicia(msg) { return this.mascara(msg); }
}

// ---------- servidor ----------
export class Servidor {
  constructor() { this.banco = new Map(); this.pepper = randomBytes(32); }

  guarda(reg) { this.banco.set(reg.usuario, reg); }

  // passo 2. Usuário que não existe recebe um sal falso estável, para não denunciar quem existe.
  desafia({ usuario }) {
    const reg = this.banco.get(usuario);
    const sal = reg ? reg.sal : hmac(sha256, this.pepper, te.encode(usuario)).slice(0, 16);
    const desafio = randomBytes(32);
    return { estado: { usuario, sal, desafio }, msg: { sal, desafio } };
  }

  // passo 4
  encapsula(estado, { mascarada }) {
    const reg = this.banco.get(estado.usuario);
    // Sem cadastro, segue com um w aleatório: a conversa falha no fim, igual a uma senha errada.
    const w = reg ? reg.w : randomBytes(32);
    const pk = desmascarar(mascarada, w, estado.desafio);
    const { cipherText: cifrado, sharedSecret } = ml_kem768.encapsulate(pk);
    const tr = transcricao(estado.usuario, estado.sal, estado.desafio, mascarada, cifrado);
    const k = chaves(sharedSecret, w, tr);
    Object.assign(estado, { reg, tr, k });
    return { cifrado, etiqueta: hmac(sha256, k.servidor, junta(rotulo('servidor'), tr)) };
  }

  // passo 6
  confere(estado, { caixa }, texto = 'Que bom te ver de novo') {
    let assinatura;
    try { assinatura = gcm(estado.k.cliente, nonceZero(), estado.tr).decrypt(caixa); }
    catch { return { ok: false }; }
    if (!estado.reg || !ml_dsa65.verify(assinatura, estado.tr, estado.reg.vk)) return { ok: false };
    const boasVindas = gcm(estado.k.sessao, nonceZero(), rotulo('boas-vindas')).encrypt(te.encode(texto));
    return { ok: true, boasVindas };
  }
}

// ---------- ataques (para o painel) ----------
// Invasor com o banco: cada palpite custa um Argon2id inteiro.
export function testaPalpiteNoBanco(palpite, reg) {
  const { w } = derivaDaSemente(semente(palpite, reg.sal));
  return iguais(w, reg.w);
}
// Espião na rede: desmascara com o palpite e vê se sai algo que parece chave. Sempre parece.
export function testaPalpiteDoEspiao(palpite, sal, desafio, mascarada) {
  const { w } = derivaDaSemente(semente(palpite, sal));
  const pk = desmascarar(mascarada, w, desafio);
  return { pk, valida: pareceChaveValida(pk) };
}
