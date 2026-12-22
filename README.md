# Dark Factory: Exposure

Five AI seats built this service from the spec, with one human message at the start. It tracks which of a company's deployments run software with known security flaws. Each day it decides which upgrades to install in the few slots available.

- **Track:** Exposure
- **Team:** Arnold Okoye
- **Finished stages:** 4 of 4
- **Delivery time:** 5 h 52 min, from the dispatch to the final report
- **Video:** [2 minutes, with captions](docs/dark-factory-exposure.mp4)
- **Slides:** [PDF](docs/dark-factory-exposure-slides.pdf)

![Dashboard with 447 open exposures, 3 exploited and 6 overdue](docs/dashboard.png)

*Stage 4 dashboard after 45 simulated days. The data comes from the event's simulator.*

## Run it

Start with stage 4, which includes everything before it.

```sh
cd stage-4
docker build -t exposure-stage-4 .
docker run --name exposure-stage-4 -p 8080:8080 -e PORT=8080 exposure-stage-4
```

Then open http://127.0.0.1:8080/dashboard. A new service is empty until you load data through its API.

| Folder | What it adds | How to run it |
|---|---|---|
| [stage-1/](stage-1/) | The service, its rules and the upgrade plan | [RUN.md](stage-1/RUN.md) |
| [stage-2/](stage-2/) | More package ecosystems and the dashboard | [RUN.md](stage-2/RUN.md) |
| [stage-3/](stage-3/) | Packages that depend on each other, and views of past days | [RUN.md](stage-3/RUN.md) |
| [stage-4/](stage-4/) | Changed advisories, late reports and accepted risk | [RUN.md](stage-4/RUN.md) |

## Where to look

- [FACTORY.md](FACTORY.md): how the factory works, how to build your own, what it cost, what it caught and what went wrong.
- [mandates/](mandates/): the standing instructions for each seat. They work for other specs too.
- [setup/](setup/): step-by-step setup, seat launchers and a dispatch template.
- [room.json](room.json): the full room, unedited.
- [usage.json](usage.json): tokens used, per model.
- [evidence/](evidence/): the band's defect ledger, plans, reviews and score reports.
