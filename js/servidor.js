// O "servidor": um Web Worker separado da página. Só conversa por mensagens, como pela rede.
import { Servidor, cadastrar } from './protocolo.js';

const srv = new Servidor();
const estados = new Map();
let proximo = 0;

onmessage = ({ data: { id, op, msg } }) => {
  try {
    let r;
    switch (op) {
      case 'cadastro': srv.guarda(msg); r = { ok: true }; break;
      case 'desafia': {
        const d = srv.desafia(msg);
        const sessao = ++proximo;
        estados.set(sessao, d.estado);
        r = { sessao, ...d.msg };
        break;
      }
      case 'encapsula': r = srv.encapsula(estados.get(msg.sessao), msg); break;
      case 'confere': r = srv.confere(estados.get(msg.sessao), msg); estados.delete(msg.sessao); break;
      // O que um invasor levaria se copiasse o banco.
      case 'copiaDoBanco': r = srv.banco.get(msg.usuario) || null; break;
      // Servidor falso: não tem o banco, então chuta uma senha e cadastra o chute.
      case 'chuta': srv.guarda(cadastrar(msg.usuario, msg.palpite, msg.sal)); r = { ok: true }; break;
      default: throw new Error('op desconhecida');
    }
    postMessage({ id, r });
  } catch (e) { postMessage({ id, erro: e.message }); }
};
