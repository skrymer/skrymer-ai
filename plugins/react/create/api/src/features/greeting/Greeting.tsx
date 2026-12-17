import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { greetOptions } from "@/api/generated/@tanstack/react-query.gen"
import { Button } from "@/components/ui/button"

// The starter screen: the greeting the backend's example endpoint, GET /api/greetings, answers for a
// name, asked for through the query options Hey API generates from the backend's OpenAPI document.
export function Greeting() {
  const [draft, setDraft] = useState("")
  const [name, setName] = useState("")
  const greeting = useQuery(greetOptions({ query: { name } }))

  return (
    <section aria-label="Greeting" className="flex flex-col gap-2">
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          setName(draft)
        }}
      >
        <label className="flex flex-col">
          Name
          <input
            className="rounded-md border px-2 py-1"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <Button type="submit">Greet</Button>
      </form>
      {greeting.isPending && <p>Loading the greeting</p>}
      {greeting.isError && (
        <p role="alert">The greeting couldn&apos;t be loaded.</p>
      )}
      {greeting.isSuccess && <p role="status">{greeting.data.message}</p>}
    </section>
  )
}
