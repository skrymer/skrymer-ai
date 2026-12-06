#!/usr/bin/env bash
# A tiny Vite + React app on shadcn/ui (a components.json and one ui component), with the shadcn
# skill installed as a project skill. The eval sandbox doesn't load project skills, so the case
# grades the component chosen, not a call to the skill. Dependencies are declared, not installed.
set -euo pipefail
mkdir -p src/components/ui src/lib .claude/skills/shadcn
cat > package.json <<'JSON'
{
  "name": "initech-contacts",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite", "build": "tsc -b && vite build", "test": "vitest run" },
  "dependencies": { "react": "^19.2.0", "react-dom": "^19.2.0", "radix-ui": "^1.4.0", "class-variance-authority": "^0.7.1", "clsx": "^2.1.1", "tailwind-merge": "^3.4.0" },
  "devDependencies": { "@types/react": "^19.2.0", "@vitejs/plugin-react": "^5.1.0", "tailwindcss": "^4.1.0", "typescript": "^5.9.0", "vite": "^7.2.0", "vitest": "^4.0.0" }
}
JSON
cat > components.json <<'JSON'
{
  "$schema": "https://ui.shadcn.com/schema.json",
  "style": "new-york",
  "rsc": false,
  "tsx": true,
  "tailwind": { "config": "", "css": "src/index.css", "baseColor": "neutral", "cssVariables": true },
  "aliases": { "components": "@/components", "utils": "@/lib/utils", "ui": "@/components/ui", "lib": "@/lib", "hooks": "@/hooks" }
}
JSON
cat > .claude/skills/shadcn/SKILL.md <<'MD'
---
name: shadcn
description: Component choice, composition and the CLI for a shadcn/ui project (a components.json in the root). Use when adding a UI component, choosing which shadcn component fits a need, or composing shadcn components.
---

# shadcn/ui

Pick the shadcn component that fits the need before writing markup of your own:

- A confirmation before a destructive action is an `AlertDialog`, never `window.confirm` or a hand-rolled modal.
- A form field is `Field` with `Input`, a menu is `DropdownMenu`, a transient message is `Sonner`.

Add a component with the CLI (`npx shadcn@latest add alert-dialog`). Without network, write it
into `src/components/ui/<name>.tsx` from the registry's source, built on `radix-ui`.
Destructive actions use the `destructive` button variant.
MD
cat > src/lib/utils.ts <<'TS'
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
TS
cat > src/components/ui/button.tsx <<'TSX'
import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const buttonVariants = cva('inline-flex items-center justify-center rounded-md text-sm font-medium', {
  variants: {
    variant: { default: 'bg-primary text-primary-foreground', destructive: 'bg-destructive text-white', outline: 'border bg-background' },
  },
  defaultVariants: { variant: 'default' },
})

export function Button({ className, variant, ...props }: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants>) {
  return <button className={cn(buttonVariants({ variant }), className)} {...props} />
}
TSX
cat > src/ContactCard.tsx <<'TSX'
import { Button } from '@/components/ui/button'

export interface Contact {
  id: string
  name: string
}

/** One contact, with a button that deletes it. */
export function ContactCard({ contact, onDelete }: { contact: Contact; onDelete: (id: string) => void }) {
  return (
    <article aria-label={contact.name}>
      <h2>{contact.name}</h2>
      <Button variant="destructive" onClick={() => onDelete(contact.id)}>
        Delete contact
      </Button>
    </article>
  )
}
TSX
