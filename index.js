const { OpenAI } = require("openai");
const readline = require("readline");
const { getSystemPrompt } = require("./prompts");
const { executeTool } = require("./tools");


const openai = new OpenAI({
    apiKey: process.env.NVIDIA_API_KEY || 'YOUR_NVIDIA_API_KEY_HERE',
    baseURL: 'https://integrate.api.nvidia.com/v1',
});


const MODELS = [
    { id: "qwen/qwq-32b", name: "QwQ 32B", params: "32B" },
    { id: "google/gemma-2-27b-it", name: "Gemma 2 27B", params: "27B" },
    { id: "tiiuae/falcon3-7b-instruct", name: "Falcon3 7B", params: "7B" },
    { id: "google/gemma-7b", name: "Gemma 7B", params: "7B" },
    { id: "mistralai/mamba-codestral-7b-v0.1", name: "Codestral 7B", params: "7B" },
    { id: "google/gemma-2-2b-it", name: "Gemma 2 2B", params: "2B" },
];

let currentModelIdx = 0;
const CWD = process.cwd();
const STREAM_TIMEOUT_MS = 15000; 


const C = {
    reset: '\x1b[0m',
    bold: '\x1b[1m',
    dim: '\x1b[2m',
    green: '\x1b[32m',
    cyan: '\x1b[36m',
    yellow: '\x1b[33m',
    magenta: '\x1b[35m',
    red: '\x1b[31m',
    blue: '\x1b[34m',
    gray: '\x1b[90m',
};


const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});
const ask = (query) => new Promise((resolve) => rl.question(query, resolve));


let messages = [];


function stripThinkTags(text) {
    
    text = text.replace(/<think>[\s\S]*?<\/think>/g, '');
    // Remove everything before first </think> (model starts thinking without opening tag)
    text = text.replace(/^[\s\S]*?<\/think>/g, '');
    return text.trim();
}

// ─── Tool Call Parsing (robust — handles mismatched tags) ─
function parseToolCalls(text) {
    const toolCalls = [];
    const seen = new Set();

    // Pattern 1: standard <tool_call>...</tool_call>
    const regex1 = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g;
    // Pattern 2: model sometimes uses <think> as opening but </tool_call> as closing
    const regex2 = /(?:<think>|<think>\n)\s*(\{[\s\S]*?"name"[\s\S]*?"params"[\s\S]*?\})\s*<\/tool_call>/g;
    // Pattern 3: loose JSON with name+params near </tool_call>
    const regex3 = /(\{\s*"name"\s*:\s*"\w+"\s*,\s*"params"\s*:\s*\{[\s\S]*?\}\s*\})\s*\n?\s*<\/tool_call>/g;

    for (const regex of [regex1, regex2, regex3]) {
        let match;
        while ((match = regex.exec(text)) !== null) {
            try {
                const parsed = JSON.parse(match[1]);
                if (parsed.name && parsed.params !== undefined) {
                    const key = JSON.stringify(parsed);
                    if (!seen.has(key)) {
                        seen.add(key);
                        toolCalls.push(parsed);
                    }
                }
            } catch (e) {
                // try to extract JSON from the match
                const jsonMatch = match[1].match(/\{[\s\S]*\}/);
                if (jsonMatch) {
                    try {
                        const parsed = JSON.parse(jsonMatch[0]);
                        if (parsed.name && parsed.params !== undefined) {
                            const key = JSON.stringify(parsed);
                            if (!seen.has(key)) {
                                seen.add(key);
                                toolCalls.push(parsed);
                            }
                        }
                    } catch (_) { }
                }
            }
        }
    }
    return toolCalls;
}

// ─── Clean Response (remove think + tool_call blocks) ─────
function getCleanResponse(text) {
    let clean = text.replace(/<tool_call>[\s\S]*?<\/tool_call>/g, '');
    clean = stripThinkTags(clean);
    return clean.trim();
}

// ─── Spinner ──────────────────────────────────────────────
function startSpinner(label = 'Thinking') {
    const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    let i = 0;
    const id = setInterval(() => {
        process.stdout.write(`\r${C.dim}  ${frames[i]} ${label}...${C.reset}  `);
        i = (i + 1) % frames.length;
    }, 80);
    return () => {
        clearInterval(id);
        process.stdout.write('\r\x1b[K'); 
    };
}


async function callModel(modelId) {
    let fullResponse = '';
    let insideThink = false;
    let insideToolCall = false;
    let buffer = '';
    let headerPrinted = false;

    const completion = await openai.chat.completions.create({
        model: modelId,
        messages: [
            { role: "system", content: getSystemPrompt(CWD) },
            ...messages
        ],
        temperature: 0.6,
        top_p: 0.7,
        max_tokens: 16000,
        stream: true
    });

    let gotFirstChunk = false;

    // Timeout: if no chunk arrives within STREAM_TIMEOUT_MS, abort
    const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => {
            if (!gotFirstChunk) reject(new Error('STREAM_TIMEOUT'));
        }, STREAM_TIMEOUT_MS);
    });

    
    const iterator = completion[Symbol.asyncIterator]();

    
    const firstResult = await Promise.race([
        iterator.next(),
        timeoutPromise
    ]);
    gotFirstChunk = true;

    
    if (!firstResult.done) {
        const content = firstResult.value.choices[0]?.delta?.content || '';
        fullResponse += content;
        buffer += content;
    }

    // Process remaining chunks (no timeout needed, stream is flowing)
    if (!firstResult.done) {
        for await (const chunk of { [Symbol.asyncIterator]: () => iterator }) {
            const content = chunk.choices[0]?.delta?.content || '';
            fullResponse += content;
            buffer += content;

            // Process buffer for display
            while (buffer.length > 0) {
                if (!insideThink && !insideToolCall) {
                    // Check for <think> opening
                    const thinkIdx = buffer.indexOf('<think>');
                    const toolIdx = buffer.indexOf('<tool_call>');

                    // Find which tag comes first
                    let firstTag = null;
                    let firstIdx = buffer.length;

                    if (thinkIdx !== -1 && thinkIdx < firstIdx) { firstTag = 'think'; firstIdx = thinkIdx; }
                    if (toolIdx !== -1 && toolIdx < firstIdx) { firstTag = 'tool'; firstIdx = toolIdx; }

                    if (firstTag === 'think') {
                        
                        const before = buffer.slice(0, firstIdx);
                        if (before) {
                            if (!headerPrinted) { process.stdout.write(`\n${C.cyan}${C.bold}  Agent:${C.reset} `); headerPrinted = true; }
                            process.stdout.write(`${C.cyan}${before}${C.reset}`);
                        }
                        buffer = buffer.slice(firstIdx + 7); 
                        insideThink = true;
                        if (!headerPrinted) { process.stdout.write(`\n`); headerPrinted = true; }
                        process.stdout.write(`${C.gray}  💭 `);
                    } else if (firstTag === 'tool') {
                        const before = buffer.slice(0, firstIdx);
                        if (before) {
                            if (!headerPrinted) { process.stdout.write(`\n${C.cyan}${C.bold}  Agent:${C.reset} `); headerPrinted = true; }
                            process.stdout.write(`${C.cyan}${before}${C.reset}`);
                        }
                        buffer = buffer.slice(firstIdx + 11); 
                        insideToolCall = true;
                    } else {
                        
                        let safe = buffer.length;
                        const partials = ['<think>', '<tool_call>'];
                        for (const tag of partials) {
                            for (let i = 1; i < tag.length && i <= buffer.length; i++) {
                                if (tag.startsWith(buffer.slice(-i))) {
                                    safe = Math.min(safe, buffer.length - i);
                                }
                            }
                        }
                        if (safe > 0) {
                            const text = buffer.slice(0, safe);
                            if (!headerPrinted) { process.stdout.write(`\n${C.cyan}${C.bold}  Agent:${C.reset} `); headerPrinted = true; }
                            process.stdout.write(`${C.cyan}${text}${C.reset}`);
                        }
                        buffer = buffer.slice(safe);
                        break;
                    }
                } else if (insideThink) {
                    const closeIdx = buffer.indexOf('</think>');
                    if (closeIdx !== -1) {
                        
                        process.stdout.write(`${C.gray}${buffer.slice(0, closeIdx)}${C.reset}\n`);
                        buffer = buffer.slice(closeIdx + 8);
                        insideThink = false;
                    } else {
                        
                        if (buffer.length > 8) {
                            process.stdout.write(`${C.gray}${buffer.slice(0, -8)}${C.reset}`);
                            buffer = buffer.slice(-8);
                        }
                        break;
                    }
                } else if (insideToolCall) {
                    const closeIdx = buffer.indexOf('</tool_call>');
                    if (closeIdx !== -1) {
                        buffer = buffer.slice(closeIdx + 12);
                        insideToolCall = false;
                    } else {
                        if (buffer.length > 12) buffer = buffer.slice(-12);
                        break;
                    }
                }
            }
        }
    }

    
    if (buffer.length > 0 && !insideToolCall) {
        if (insideThink) {
            process.stdout.write(`${C.gray}${buffer}${C.reset}`);
        } else {
            if (!headerPrinted) { process.stdout.write(`\n${C.cyan}${C.bold}  Agent:${C.reset} `); }
            process.stdout.write(`${C.cyan}${buffer}${C.reset}`);
        }
    }
    process.stdout.write(`${C.reset}\n`);

    if (!fullResponse.trim()) {
        throw new Error('EMPTY_RESPONSE');
    }

    return fullResponse;
}


async function callModelWithFallback() {
    const startIdx = currentModelIdx;
    let tried = 0;

    while (tried < MODELS.length) {
        const model = MODELS[currentModelIdx];
        console.log(`${C.dim}  📡 Using: ${model.name} (${model.params})${C.reset}`);

        try {
            const response = await callModel(model.id);
            return response;
        } catch (e) {
            const isTimeout = e.message === 'STREAM_TIMEOUT';
            const isEmpty = e.message === 'EMPTY_RESPONSE';
            const isConnection = e.message?.includes('Connection') || e.message?.includes('connect') ||
                e.code === 'ECONNREFUSED' || e.code === 'ECONNRESET' ||
                e.status === 429 || e.status === 503 || e.status === 502;

            if (isTimeout || isEmpty || isConnection) {
                const nextIdx = (currentModelIdx + 1) % MODELS.length;
                const nextModel = MODELS[nextIdx];
                console.log(`${C.yellow}  ⚠ ${model.name} unavailable (${isTimeout ? 'timeout' : isEmpty ? 'empty response' : 'connection error'})${C.reset}`);
                console.log(`${C.yellow}  ↻ Switching to ${nextModel.name} (${nextModel.params})...${C.reset}`);
                currentModelIdx = nextIdx;
                tried++;
            } else {
                throw e; 
            }
        }
    }

    throw new Error('All models are unavailable. Please try again later.');
}


function formatParams(params) {
    return Object.entries(params)
        .map(([k, v]) => {
            const val = typeof v === 'string'
                ? (v.length > 80 ? v.slice(0, 80) + '…' : v)
                : JSON.stringify(v);
            return `    ${C.dim}${k}: ${val}${C.reset}`;
        })
        .join('\n');
}


async function agentLoop(userMessage) {
    messages.push({ role: "user", content: userMessage });

    const executedCalls = new Set(); 

    let iteration = 0;
    while (true) {
        iteration++;
        const response = await callModelWithFallback();
        messages.push({ role: "assistant", content: response });

        const toolCalls = parseToolCalls(response);

        
        if (toolCalls.length === 0) break;

        
        const newCalls = toolCalls.filter(tc => {
            const key = JSON.stringify(tc);
            if (executedCalls.has(key)) {
                console.log(`${C.yellow}  ⏭ Skipping duplicate: ${tc.name}${C.reset}`);
                return false;
            }
            return true;
        });

        if (newCalls.length === 0) {
            console.log(`${C.yellow}  ■ Stopping — agent is repeating the same actions${C.reset}`);
            break;
        }

        
        let toolResultsMsg = '';
        for (const tc of newCalls) {
            const key = JSON.stringify(tc);
            executedCalls.add(key);

            console.log(`\n${C.yellow}  ⚡ ${tc.name}${C.reset}`);
            if (tc.params) {
                console.log(formatParams(tc.params));
            }

            try {
                const result = executeTool(tc.name, tc.params || {});
                const truncated = result.length > 8000
                    ? result.slice(0, 8000) + '\n...(truncated)'
                    : result;
                toolResultsMsg += `<tool_result>\n<name>${tc.name}</name>\n<output>\n${truncated}\n</output>\n</tool_result>\n`;
                console.log(`${C.green}  ✓ Success${C.reset}`);
            } catch (e) {
                toolResultsMsg += `<tool_result>\n<name>${tc.name}</name>\n<error>${e.message}</error>\n</tool_result>\n`;
                console.log(`${C.red}  ✗ Error: ${e.message}${C.reset}`);
            }
        }

        // Feed tool results back to the model
        messages.push({ role: "user", content: toolResultsMsg });

        console.log(`${C.dim}  ── step ${iteration} ──${C.reset}`);
    }
}

// ─── Main ─────────────────────────────────────────────────
async function main() {
    console.log(`
${C.magenta}${C.bold}  ╔══════════════════════════════════════════╗
  ║   🤖  AI Coding Agent                   ║
  ║                                          ║
  ║   Commands:                              ║
  ║     exit   — quit the agent              ║
  ║     clear  — reset conversation          ║
  ╚══════════════════════════════════════════╝${C.reset}
${C.dim}  Working directory: ${CWD}${C.reset}
${C.dim}  Models (auto-fallback): ${MODELS.map(m => m.name).join(' → ')}${C.reset}
`);

    while (true) {
        const userInput = await ask(`${C.green}${C.bold}  You: ${C.reset}`);

        if (!userInput.trim()) continue;

        if (userInput.trim().toLowerCase() === 'exit') {
            console.log(`\n${C.magenta}  Goodbye! 👋${C.reset}\n`);
            rl.close();
            break;
        }

        if (userInput.trim().toLowerCase() === 'clear') {
            messages = [];
            console.log(`${C.dim}  ↺ Conversation cleared.${C.reset}\n`);
            continue;
        }

        try {
            await agentLoop(userInput.trim());
        } catch (e) {
            console.log(`\n${C.red}  Error: ${e.message}${C.reset}`);
        }
        console.log('');
    }
}

main();