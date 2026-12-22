# Roadmap

There is no fixed roadmap and there are no dates. Patron’s Box is worked on in spare time on weekends. These are ideas worth exploring, in no particular order. If one interests you, open an issue or a pull request.

## To explore

- **Docker image.** Serve the app as a Docker image, so it is easy to host on a VPS or another machine.
- **Lightweight sync client.** A small app for the machine running the Deadlock client that sends the broadcast CDN URL and game time to a Patron’s Box hosted elsewhere. That would bring auto-follow (which reads the console log of a client launched with `-condebug`) to remote and VPS installs.
- **Larger dashboards.** Let modules build full analytics dashboards, beyond Studio sources and per-match reports.
- **Agentic analysis.** Make it easier for AI agents to read match data, run analysis and build modules.
- **Broadcast assistance.** Modules, or a variant of the tool, that help casters and producers live:
  - flag likely fights from damage, hero distances and player health;
  - call out highlight moments, such as an ultimate countered by a Counterspell, on a running timeline casters can talk through on the fly;
  - switch POVs or OBS scenes automatically on predicted events, such as an early parry in lane or a low-health player starting to take damage.
- **Module library and manager.** Today a few trusted sample modules ship with the app, and installing others means copying folders. A separate repository could serve as a module library, with an in-app browser to find and install modules. The catch is trust: modules run code, so every module in a library would need to be audited, reviewed and approved before listing. Whether that burden is worth taking on is still an open question.
- **Deeper competitive analysis.** The extracted match data is rich enough that the main limit is imagination. Ideas include tracking player tendencies, predicting plays from those tendencies, sharper broadcast analysis and tools for personal improvement.
- **Micro applications.** Split the service into smaller, separate applications (for example parsing, storage, the producer UI and broadcast pages) that can run and scale on their own.
- **Hosted version.** Host Patron’s Box so it can be used without a local install. The catch is server costs, which nobody is keen to pay.
- **UI redesign.** Rework the producer UI from the ground up, improving layout, flow and polish across Studio, Matches and Modules.
- **Better settings.** Improve module and platform settings in the UI, and set guidelines and requirements for how new modules declare and present their settings.
- **Module requirements and boundaries.** Define clearer requirements, guidelines and limits for modules: what a module must provide, what it may do, and where its responsibilities end.
- **Missing game events.** Keep searching the extracted game data, from both replays and live broadcasts, for game events we don't capture yet. Review what turns up and add the useful ones to the standard streams and the [data reference](docs/data-reference.md).
