# NVIDIA AI Coding Agent CLI

A powerful, command-line based AI coding agent that uses NVIDIA's API to interact with top-tier open-source Large Language Models (like QwQ 32B, Gemma 2 27B, Falcon3 7B). It features streaming responses, an automatic model fallback mechanism, thought block parsing, and tool-calling capabilities.

## Features
- **Streaming Output**: Watch the AI think and type its response in real-time.
- **Model Fallback Mechanism**: Automatically switches to the next available model if the current one is unavailable, times out, or returns an error.
- **Thought Parsing**: Extracts and neatly displays `<think>` blocks in gray text so you can see the model's reasoning without cluttering the output.
- **Tool Calling**: Allows the model to autonomously call local tools and view their results (robust parser handles mismatched `<tool_call>` XML/JSON tags).
- **Beautiful CLI UI**: Spinner loaders, color-coded text, and clear separators make the terminal experience delightful.

## Setup

1. **Clone the repository**:
   ```bash
   git clone <your-repo-url>
   cd <your-repo-directory>
   ```

2. **Install dependencies**:
   ```bash
   npm install openai
   ```
   *(Note: Ensure you have `prompts.js` and `tools.js` in the same directory, as they are required by the main script).*

3. **Configure API Key**:
   To connect to the NVIDIA API, you need an API key. You can provide it in two ways:
   - Set the `NVIDIA_API_KEY` environment variable:
     ```bash
     export NVIDIA_API_KEY="your-nvidia-api-key"
     ```
   - Or replace `'YOUR_NVIDIA_API_KEY_HERE'` directly in `index.js` under the configuration block.

## Usage

Run the agent with Node.js:
```bash
node index.js
```

### Commands inside the CLI
- `exit` - Quits the agent.
- `clear` - Resets the conversation history.

## Modifying Models
You can easily adjust the models used by the agent by editing the `MODELS` array inside `index.js`. Models are prioritized from top to bottom.
