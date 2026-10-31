import { useEffect, useState } from "react";
import { connect, send, subscribe } from "./core";

// Provisional de H0-02: comprueba ping y 10 mensajes. H0-03 lo sustituye.
export function App() {
  const [estado, setEstado] = useState("conectando");
  const [texto, setTexto] = useState("");

  useEffect(() => {
    const quitar = subscribe((m) => {
      if (m.t === "pong") {
        setEstado("pong recibido");
        void send({ t: "sim_start", seed: 421, count: 10, chars_por_delta: 64, hz: 30 });
      }
      if (m.t === "msg_delta") setTexto((t) => t + m.text);
      if (m.t === "sim_done") setEstado("pong recibido, sim_done");
    });
    connect()
      .then(() => send({ t: "ping" }))
      .catch((e) => setEstado(String(e)));
    return quitar;
  }, []);

  return (
    <div style={{ padding: 32, height: "100%", overflow: "auto" }}>
      <p>{estado}</p>
      <pre style={{ whiteSpace: "pre-wrap" }}>{texto}</pre>
    </div>
  );
}
