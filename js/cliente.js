// O seu aparelho: a senha entra aqui e não sai. Worker para o Argon2id não travar a tela.
import { Cliente, ClienteIntruso, cadastrar } from './protocolo.js';

let cli = null;
onmessage = ({ data: { id, op, msg } }) => {
  try {
    let r;
    switch (op) {
      case 'cadastrar': r = cadastrar(msg.usuario, msg.senha); break;
      case 'novo': cli = new Cliente(msg.usuario, msg.senha); r = { ok: true }; break;
      case 'intruso': cli = new ClienteIntruso(msg.usuario, msg.w); r = { ok: true }; break;
      case 'inicia': r = cli.inicia(msg); break;
      case 'responde': r = cli.responde(msg); break;
      case 'abre': r = { texto: cli.abre(msg) }; cli = null; break;
      default: throw new Error('op desconhecida');
    }
    postMessage({ id, r });
  } catch (e) { postMessage({ id, erro: e.message }); }
};
