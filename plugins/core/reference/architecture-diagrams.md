# Architecture of {{name}}

The [C4 model](https://c4model.com) of {{name}}, drawn in Mermaid so it renders where the code is read. The System Context and Container diagrams are always kept. Add a Component diagram under its own heading only where a container's insides need explaining, and never a Code diagram: the code draws itself.

Update a diagram in the change that adds or removes a container or an external system, or changes how two of them talk. Keep each diagram to about 10–12 elements, and split one that grows past that. Label every container with its technology and every relationship with its protocol. Where `C4Container`'s fixed layout fights the diagram, draw it as a `flowchart` with the same elements and labels.

## System Context

```mermaid
C4Context
  title System Context of {{name}}
  %% skrymer-ai:placeholder: /core:architecture draws this diagram from the code and the architecture ADR.
  Person(user, "User", "Who uses {{name}}")
  System(system, "{{name}}", "What {{name}} does for them")
  System_Ext(external, "External system", "A system {{name}} depends on")
  Rel(user, system, "Uses")
  Rel(system, external, "Calls", "HTTPS")
```

## Containers

```mermaid
C4Container
  title Containers of {{name}}
  %% skrymer-ai:placeholder: /core:architecture draws this diagram from the code and the architecture ADR.
  Person(user, "User", "Who uses {{name}}")
  System_Boundary(boundary, "{{name}}") {
    Container(app, "App", "Technology", "What it does")
    ContainerDb(db, "Database", "Technology", "What it stores")
  }
  Rel(user, app, "Uses", "HTTPS")
  Rel(app, db, "Reads and writes", "SQL")
```
