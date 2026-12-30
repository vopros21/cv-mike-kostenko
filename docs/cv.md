# Mike Kostenko

**Software Engineer (Java, Backend, Fintech)**

[contact@singledev.eu](mailto:contact@singledev.eu) · +351 913 602 401 · [linkedin.com/in/mike-kostenko](https://www.linkedin.com/in/mike-kostenko) · [github.com/vopros21](https://github.com/vopros21) · [singledev.eu](https://singledev.eu) · Porto, Portugal · EU work authorisation

## Summary

Software engineer with Java as the professional core: 3+ years of Java backend and desktop development and 8 years in fintech at Devexperts (including 4+ years in QA). Also builds and runs own backend services, data pipelines and LLM features end to end. Oracle Certified Professional, Java SE 21. Core stack: Java 21, Spring, SQL/PostgreSQL, JUnit 5, Mockito, Swing, Git, CI/CD (GitHub Actions). Strong in testing, test performance and code review. Seeking senior software engineering roles, ideally backend with Java at the core, remote within the EU.

## Work Experience

### Java Developer, Devexperts – Porto, Portugal | Jan 2023 – Present

Developing and maintaining modules of a large-scale fintech platform across the lifecycle, from requirements to deployment.

- Cut unit test suite runtime by 83% by introducing concurrent test execution (Java concurrency, JUnit).
- Wrote the team's troubleshooting guide for unit test failures.
- Built the persistence layer (DAO, Spring) that stores corporate actions such as dividends and splits in the database.
- Added unit tests for candle subscription-symbol logic (CandlePrice/CandleAlignment) edge cases.

- Analyse, estimate and implement backlog tasks; review pull requests for code quality and performance; support releases.

#### Internal platform: [Parking Service](https://singledev.eu/projects/parking.html) | 2025 – Present

- Designed, built and operate the office parking booking system used by ~80 employees (~100 bookings/week): half-day slots, waitlist queue, Slack notifications, admin audit log.
- Migrated it from managed cloud hosting to a self-hosted company Linux VM with PostgreSQL; set up automated daily backups, off-site copies and a tested restore procedure.
- Introduced spec-driven, AI-assisted development (Kiro): requirements, design and task breakdown, with characterization tests before refactoring core booking logic.

### QA Engineer, Devexperts – relocated to Porto in 2020 | Aug 2018 – Dec 2022

Ensuring quality and reliability of a complex fintech platform through structured testing and cross-team collaboration.

- Increased test coverage by 15% through automated tests (Python, Bash), significantly reducing manual effort.

- Wrote test cases and requirements docs, ran functional and regression testing, and automated QA tasks with Bash and Python.

## Projects

### [Prazo](https://singledev.eu/projects/prazo.html) | Telegram bot | 2026 – Present | Java 21, Spring Boot, PostgreSQL, Flyway

Reminds people in Portugal of official deadlines, in English, Portuguese or Russian; each year's rules live in YAML, reminders queue in PostgreSQL with retry.

### [Router dashboard](https://singledev.eu/projects/router-dashboard.html) | Web app | 2026 – Present | Java 21, Spring Boot 3

Read-only home router dashboard: encrypted router protocol, lockout circuit breaker, outage and new-device alerts.

### [Idea engine](https://singledev.eu/projects/idea-engine.html) | Personal tool | 2026 – Present | Python, FastAPI, LLM API, local embeddings

Finds new ideas, connects them with old notes and nudges the stalled ones forward. A daily AI agent (a scheduled Claude task) reads several sources and saves only ideas worth keeping; notes are grouped into themes and matched to projects, with embeddings computed on the Raspberry Pi; a Telegram bot brings back old ideas and suggests one small next step each evening.

### [Stat snapshot](https://singledev.eu/projects/stat-snapshot.html) | Data archive | 2026 – Present | Python, PostgreSQL, systemd, Raspberry Pi

Daily archive of official statistics (Eurostat, INE, Banco de Portugal, EU Weekly Oil Bulletin) that flags silent revisions of past values.

Each night's digest of every check is timestamped in Bitcoin with OpenTimestamps; an encrypted copy goes to Cloudflare R2.

### [One connected home system](https://singledev.eu/#systems) | Home system | 2026 – Present | Python, SQLite, FastAPI, DeepSeek API, Raspberry Pi

Three connected services: a kitchen stock tracker that reads receipts with plain rules and flags what is running low; a family Telegram bot that ranks dinners by plain arithmetic and asks an LLM only for recipes (cache first, monthly budget cap); a multi-user web archive with search, tags and a web view, read by the family bot with read-only access.

### [PNCT Territories Map](https://singledev.eu/projects/pnct.html) | Web app | 2026 – Present | TypeScript, MapLibre GL, Vite, Python, Playwright, Cloudflare Pages

Interactive map of Portugal's PNCT-eligible territories, with Idealista property-search links for each area, and climate and population projections to 2055.

## Skills

- **Languages:** Java (21), Swift, Groovy, Bash, Python, TypeScript
- **Frameworks:** Spring, Spring Boot, REST APIs, Swing, SwiftUI, picocli
- **Web:** Node.js, Fastify, React, MapLibre GL
- **Databases:** SQL, Oracle SQL, PostgreSQL, MySQL, SQLite, Liquibase
- **Testing:** JUnit 5, Mockito, TDD
- **Tools:** Git, Maven, Gradle, Continuous Integration/Delivery (CI/CD), GitHub Actions, Linux, JIRA, Splunk, IntelliJ IDEA, Xcode
- **Practices:** Agile/Scrum, Code review

## Certifications

- **Oracle Certified Professional (OCP): Java SE 21 Developer** – Oracle, Sep 2025
- **Courses:** GitHub Actions, GitHub Foundations (Microsoft Learn); 100 Days of SwiftUI (Hacking with Swift)

## Education

- **Master's degree** – Rostov State University of Transport Communication

## Languages

English (C1), Portuguese (A2)
