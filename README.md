# EIP

Engineering Intelligence Platform.

EIP is a software engineering agent intended to help analyze, plan, implement, test, review, and maintain software projects.

## Current Status

Version: 0.1.0

Current milestone:

- TypeScript project
- CLI foundation
- Automated tests
- ESLint
- Prettier
- Git repository

AI capabilities are intentionally not enabled yet.

## Long-Term Vision

EIP will eventually provide:

1. Repository understanding
2. Architecture analysis
3. Task planning
4. Code generation and modification
5. Automated testing
6. Error diagnosis and repair
7. Security review
8. Git and GitHub integration
9. Project memory
10. Multi-agent workflows
11. Deployment assistance
12. Human approval controls

## Development Principle

AI-generated changes must be reviewable, testable, reversible, and explainable.

## Technology Direction

Initial implementation:

- Node.js
- TypeScript
- Git
- GitHub
- Ollama
- Docker

Future components may include:

- LangGraph
- PostgreSQL
- pgvector
- Redis
- AWS
- additional model providers

# Run directly from TypeScript source

npm run dev -- doctor

# Build and run the compiled CLI

npm run build
npm start -- doctor

# Run the linked executable, after configuring "bin" and running npm link

eip doctor
