# ADR 0001 — Initial EIP Architecture

## Status

Accepted

## Date

2026-10-08

## Decision

EIP will initially be implemented as a local Node.js/TypeScript CLI.

## Initial Components

- Node.js 24
- TypeScript
- Commander
- Vitest
- ESLint
- Prettier
- Git
- GitHub
- Ollama

## Why Local First

A local-first implementation gives EIP controlled access to:

- source code
- Git repositories
- terminal commands
- development tools
- local AI inference

It also allows the engineering workflow to be tested before introducing AWS infrastructure or autonomous cloud execution.

## Model Strategy

The first local model is a lightweight Qwen model running through Ollama.

Large models will not be required on the development machine.

A model-provider abstraction will eventually allow EIP to use:

- local models
- cloud models
- AWS-hosted models
- other compatible providers

## Safety Principle

EIP must not initially have unrestricted authority over a repository.

Destructive operations and important repository changes require explicit approval.

## Consequences

The initial system is intentionally simple.

Features such as:

- multi-agent orchestration
- RAG
- cloud deployment
- autonomous execution

will be introduced only after the underlying engineering workflow is reliable.
