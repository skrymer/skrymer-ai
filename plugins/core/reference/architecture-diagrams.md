# Architecture of {{name}}

The [C4 model](https://c4model.com) of {{name}}, drawn in Mermaid so it renders where the code is read. The System Context and Container diagrams are always kept. Add a Component diagram under its own heading only where a container's insides need explaining, and never a Code diagram: the code draws itself.

Update a diagram in the change that adds or removes a container or an external system, or changes how two of them talk. Keep each diagram to about 10–12 elements, and split one that grows past that. Label every container with its technology, and every relationship between containers with its protocol, as [C4's notation](https://c4model.com/diagrams/notation) asks, and every relationship between software systems too; a person's relationship needs none. Label each relationship with what it does, more specific than a single word such as "Uses". An element, relationship or description with no code behind it yet carries "(planned)" in its label: after a name or a relationship's label it marks the whole element or relationship, and inside a description only the phrase it follows. In a `flowchart`, quote a label that carries it, a node's (`sso["Company SSO (planned)"]`) or an edge's (`-->|"Checks sessions with (planned)"|`). The change that builds it takes the marker off. Where `C4Container`'s fixed layout fights the diagram, draw it as a `flowchart` with the same elements and labels.

## System Context

```mermaid
C4Context
  title System Context of {{name}}
  %% skrymer-ai:placeholder: /core:architecture draws this diagram from the code and the architecture ADR.
  Person(user, "User", "Who uses {{name}}")
  System(system, "{{name}}", "What {{name}} does for them")
  System_Ext(external, "External system", "A system {{name}} depends on")
  Rel(user, system, "What they do with it")
  Rel(system, external, "What it asks of it", "HTTPS")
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
  Rel(user, app, "What they do with it")
  Rel(app, db, "Reads and writes", "SQL")
```
