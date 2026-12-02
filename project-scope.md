# AI-Powered Ticket Management System

> Portfolio project.

## Problem

We receive hundreds of support emails daily. Our agents manually read, classify, and respond to each ticket - which is
slow and leads to impersonal, canned responses.

## Solution

Build a ticket management system that uses AI to automatically classify, draft responses to, and route support tickets - delivering
faster, more personalized responses to students while freeing up agents for complex issues.

## Users & Roles

- **Students**: interact only by sending emails. No login or portal.
- **Admin**: seeded at deployment. Creates, deactivates and deletes agents. Can also view and work tickets and the dashboard.
- **Agent**: created by the admin. Works tickets: reviews/edits AI drafts, sends replies, changes status and priority.

## Ticket Model

- **Category** (exactly one): General Question, Technical Question, Refund Request — set by the AI.
- **Status**: Open, Resolved, Closed
- **Priority**: Low, Medium, High — set by the AI, editable by agents.
- **Assignment**: round-robin among active agents handling the ticket's category.

## Ticket Lifecycle

- An incoming email creates a ticket with status **Open**.
- Student replies are added to the same ticket thread.
- **Auto-resolution**: when a new ticket arrives, the AI answers it from the knowledge base (`apps/api/knowledge-base.md` for now), emails the reply and marks the ticket **Resolved** — only if the KB fully covers it and no escalation rule applies (legal threat, refund outside 30 days, chargeback, account security, low confidence). Otherwise it's left to humans. Tickets the AI is still deciding on are hidden from the ticket list; AI-resolved ones show a "Resolved by AI" mark. A student reply to an AI-resolved ticket reopens it for humans.
- For all other tickets the AI never sends anything to students. It only writes a **draft** reply; the ticket stays **Open**.
- A human reviews/edits the draft (or writes a reply manually) and sends it.
- A **Resolved** ticket is automatically **Closed** after 3 days with no reply.
- Reopening is manual: agents decide whether to reopen a ticket (no automation).

## Knowledge Base

- Stored in a Google Document, read via the Google Docs API (service account credentials).
- A **"Sync KB"** button re-fetches the doc, chunks and embeds it for retrieval (RAG).
- Drafts are grounded in retrieved chunks.

## Features

- Receive support emails and create tickets (threaded replies)
- AI-generated draft responses using the knowledge base (human review required before sending)
- Manual replies from the ticket detail view
- Ticket list with filtering and sorting
- Ticket detail view
- AI-powered ticket classification (category + priority)
- AI summaries
- Round-robin ticket assignment by category
- Auto-close of resolved tickets after 3 days
- "Sync KB" button to re-index the knowledge base
- User management (admin only): create, deactivate, delete agents
- Dashboard to view and manage all tickets

## Assignment Rules

- The admin assigns one or more categories to each agent.
- The admin is not part of the round-robin; they pick up tickets manually.
- When an agent is deactivated or deleted, their open tickets are reassigned via round-robin.
