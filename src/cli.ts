#!/usr/bin/env node

import { createProgram } from './app.js';

const program = createProgram();

await program.parseAsync(process.argv);
