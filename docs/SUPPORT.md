# Support · Soporte

*Aula, by Luum Labs.*

**English** · [Español](#español)

## Contact

- **E-mail:** [luumlabs@proton.me](mailto:luumlabs@proton.me). Write in English or Spanish; please say which device and
  which Aula version you use (*Settings → About* in Aula).
- **Bugs and ideas:** [GitHub issues](https://github.com/luumlabs/aula/issues) (you need a free GitHub account). You
  can also read there what others have asked.
- **Security problems:** report them privately, as [SECURITY.md](../SECURITY.md) explains, not in a public issue.
- **Privacy:** what Aula does with your data is in the [privacy policy](PRIVACY.md).

## Aula for iPhone and iPad: frequently asked questions

**What do I need?** A Mac, Windows PC or Linux computer with Aula (free, from the [latest release](https://github.com/luumlabs/aula/releases/latest)),
or [a server of your own](SERVER.md) running Aula, and a free Tailscale account. The app is the
window to that Aula: your courses, your progress and your AI live there. To try it without any of that, tap *Try it
with an example course* on the app's first screen.

**How do I connect it?**
1. On your computer, open Aula → *Settings → Aula on your devices*, turn it on and sign in to Tailscale (once).
2. In the app, tap *Sign in to Tailscale* and use **the same Tailscale account**. The page closes by itself when
   you're done.
3. The app finds your Aula. Type the 6-digit code that Aula shows under *Aula on your devices → Link*.

**"I can't find your Aula".** Check that *Aula on your devices* is on, that your computer and the app use the same Tailscale
account, and that Aula is open. If your Aula is a server, check that it is running and signed in to
Tailscale with that account.

**"Your Aula isn't answering".** The app found the computer but Aula doesn't reply: the computer is asleep, Aula is closed,
or *Aula on your devices* was turned off. Wake the computer or open Aula; the app keeps trying every few seconds.

**"This device needs approval".** Your Tailscale network asks for new devices to be approved. Whoever manages it can
approve the device in Tailscale's admin console; the app carries on by itself.

**There is more than one Aula.** The app asks which one to open and remembers it. To change, *Settings → Open another
Aula*.

**Does it cost anything?** Aula and the app are free, with no ads and nothing to buy. The tutor and new courses use the
AI you set up in Aula on your computer: your own account with an AI provider (which may charge you) or a free model that runs
locally on your computer.

**Does it work with Aula for Windows?** Yes (since v0.2.9): turn on *Settings → Aula on your devices* in Aula for Windows
and sign in to Tailscale. Aula uses its built-in Tailscale component and your existing courses and data directly — no Docker
or separate server required.

**How do I sign out or remove this device?** *Sign out of Tailscale* on the app's connect screens (when connected,
*Settings → Open another Aula* takes you there). To remove the device from your network for good, delete it in
Tailscale's admin console. Your courses stay on your computer.

**Can a lost iPhone or iPad see my courses?** Only while it is in your Tailscale network and linked to your Aula.
Remove it in Tailscale's admin console, and in Aula on your computer under *Settings → Aula on your devices* (*Remove*). A linked
device never sees your API keys and can't export or erase all your data.

---

## Español

### Contacto

- **Correo:** [luumlabs@proton.me](mailto:luumlabs@proton.me). Escribe en español o en inglés; di qué dispositivo y
  qué versión de Aula usas (*Ajustes → Acerca de* en Aula).
- **Fallos e ideas:** [issues de GitHub](https://github.com/luumlabs/aula/issues) (hace falta una cuenta gratuita de
  GitHub). Ahí también puedes leer lo que han preguntado otros.
- **Problemas de seguridad:** avisa en privado, como explica [SECURITY.md](../SECURITY.md), no en un issue público.
- **Privacidad:** qué hace Aula con tus datos está en la [política de privacidad](PRIVACY.md#español).

### Aula para iPhone y iPad: preguntas frecuentes

**¿Qué necesito?** Un Mac, un PC con Windows o un ordenador con Linux con Aula (gratis, en la [última versión](https://github.com/luumlabs/aula/releases/latest)),
o [tu propio servidor](SERVER.md) con Aula, y una cuenta gratuita de Tailscale. La app es la
ventana a esa Aula: tus cursos, tu progreso y tu IA viven allí. Para probarla sin nada de eso, toca *Probar con un curso
de ejemplo* en la primera pantalla de la app.

**¿Cómo la conecto?**
1. En tu ordenador, abre Aula → *Ajustes → Aula en tus dispositivos*, actívalo e inicia sesión en Tailscale (una vez).
2. En la app, toca *Iniciar sesión en Tailscale* y usa **la misma cuenta de Tailscale**. La página se cierra sola
   cuando terminas.
3. La app encuentra tu Aula. Escribe el código de 6 cifras que enseña Aula en *Aula en tus dispositivos → Vincular*.

**«No encuentro tu Aula».** Comprueba que *Aula en tus dispositivos* está activado, que tu ordenador y la app usan la misma
cuenta de Tailscale y que Aula está abierta. Si tu Aula es un servidor, comprueba que está en marcha y con
sesión iniciada en Tailscale con esa cuenta.

**«Tu Aula no responde».** La app encontró el equipo, pero Aula no contesta: el ordenador está dormido, Aula está cerrada o
se apagó *Aula en tus dispositivos*. Despierta el equipo o abre Aula; la app lo vuelve a intentar cada pocos segundos.

**«Falta aprobar este dispositivo».** Tu red de Tailscale pide aprobar los dispositivos nuevos. Quien la administra
puede aprobarlo en el panel de Tailscale; la app sigue sola.

**Hay más de una Aula.** La app pregunta cuál abrir y lo recuerda. Para cambiar, *Ajustes → Abrir otra Aula*.

**¿Cuesta algo?** Aula y la app son gratis, sin anuncios ni nada que comprar. La tutora y los cursos nuevos usan la IA
que configuraste en Aula en tu ordenador: tu propia cuenta de un servicio de IA (que puede cobrarte) o un modelo gratuito que
funciona en local.

**¿Funciona con Aula para Windows?** Sí (desde v0.2.9): activa *Ajustes → Aula en tus dispositivos* en Aula para Windows
e inicia sesión en Tailscale. Aula usa su componente integrado de Tailscale y tus cursos y datos existentes directamente,
sin Docker ni otra instancia aparte.

**¿Cómo cierro sesión o quito este dispositivo?** *Cerrar sesión de Tailscale* en las pantallas de conexión de la app
(si está conectada, *Ajustes → Abrir otra Aula* te lleva a ellas). Para quitar el dispositivo de tu red del todo,
bórralo en el panel de Tailscale. Tus cursos siguen en tu ordenador.

**¿Puede ver mis cursos un iPhone o iPad perdido?** Solo mientras esté en tu red de Tailscale y vinculado a tu Aula.
Quítalo en el panel de Tailscale y en tu ordenador, en *Ajustes → Aula en tus dispositivos* (*Quitar*). Un dispositivo
vinculado nunca ve tus claves de API ni puede exportar o borrar todos tus datos.
