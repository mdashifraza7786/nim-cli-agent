const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const toolDefinitions = [
    {
        name: 'read_file',
        description: 'Read the contents of a file at the given path. Use this to understand existing code before making changes.',
        params: { path: 'string - Absolute path to the file to read' }
    },
    {
        name: 'write_file',
        description: 'Create a new file or overwrite an existing file with the given content.',
        params: {
            path: 'string - Absolute path to the file',
            content: 'string - The full content to write to the file'
        }
    },
    {
        name: 'edit_file',
        description: 'Edit a file by replacing an exact string match with new content. Always read the file first to get the exact text.',
        params: {
            path: 'string - Absolute path to the file',
            search: 'string - The exact existing text to find (must match exactly, including whitespace)',
            replace: 'string - The new text to replace it with'
        }
    },
    {
        name: 'run_command',
        description: 'Run a shell command and return its stdout/stderr output. Use for running scripts, installing packages, git operations, etc.',
        params: {
            command: 'string - The shell command to execute',
            cwd: 'string (optional) - Working directory for the command. Defaults to current working directory.'
        }
    },
    {
        name: 'list_dir',
        description: 'List all files and subdirectories in a directory.',
        params: { path: 'string - Absolute path to the directory to list' }
    },
    {
        name: 'search_files',
        description: 'Search for a text pattern across files in a directory using grep. Returns matching lines with file paths and line numbers.',
        params: {
            pattern: 'string - The text or regex pattern to search for',
            path: 'string - The directory to search in',
            include: 'string (optional) - File glob pattern to filter, e.g. "*.js" or "*.py"'
        }
    }
];

function executeTool(name, params) {
    switch (name) {
        case 'read_file': {
            if (!fs.existsSync(params.path)) {
                return `Error: File not found: ${params.path}`;
            }
            const stat = fs.statSync(params.path);
            if (stat.size > 100000) {
                return `Error: File is too large (${stat.size} bytes). Read a smaller file or use search_files.`;
            }
            return fs.readFileSync(params.path, 'utf-8');
        }

        case 'write_file': {
            const dir = path.dirname(params.path);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            fs.writeFileSync(params.path, params.content, 'utf-8');
            return `✓ File written successfully: ${params.path}`;
        }

        case 'edit_file': {
            if (!fs.existsSync(params.path)) {
                return `Error: File not found: ${params.path}`;
            }
            const content = fs.readFileSync(params.path, 'utf-8');
            if (!content.includes(params.search)) {
                return `Error: Could not find the exact search text in the file. Make sure the search string matches exactly (including whitespace and line breaks). Use read_file first to see the exact content.`;
            }
            const newContent = content.replace(params.search, params.replace);
            fs.writeFileSync(params.path, newContent, 'utf-8');
            return `✓ File edited successfully: ${params.path}`;
        }

        case 'run_command': {
            try {
                const output = execSync(params.command, {
                    cwd: params.cwd || process.cwd(),
                    encoding: 'utf-8',
                    timeout: 30000,
                    maxBuffer: 1024 * 1024,
                    stdio: ['pipe', 'pipe', 'pipe']
                });
                return output || '(command completed with no output)';
            } catch (e) {
                const stderr = e.stderr ? e.stderr.toString() : '';
                const stdout = e.stdout ? e.stdout.toString() : '';
                return `Command failed (exit code ${e.status}):\nSTDOUT: ${stdout}\nSTDERR: ${stderr}`;
            }
        }

        case 'list_dir': {
            if (!fs.existsSync(params.path)) {
                return `Error: Directory not found: ${params.path}`;
            }
            const entries = fs.readdirSync(params.path, { withFileTypes: true });
            if (entries.length === 0) return '(empty directory)';
            return entries
                .map(e => {
                    const prefix = e.isDirectory() ? '📁' : '📄';
                    if (e.isFile()) {
                        const stat = fs.statSync(path.join(params.path, e.name));
                        const size = stat.size < 1024
                            ? `${stat.size}B`
                            : stat.size < 1024 * 1024
                                ? `${(stat.size / 1024).toFixed(1)}KB`
                                : `${(stat.size / (1024 * 1024)).toFixed(1)}MB`;
                        return `${prefix} ${e.name} (${size})`;
                    }
                    return `${prefix} ${e.name}/`;
                })
                .join('\n');
        }

        case 'search_files': {
            try {
                const includeFlag = params.include ? `--include="${params.include}"` : '';
                const cmd = `grep -rnI ${includeFlag} "${params.pattern}" "${params.path}" | head -50`;
                const result = execSync(cmd, {
                    encoding: 'utf-8',
                    maxBuffer: 1024 * 1024,
                    timeout: 10000
                });
                return result || 'No matches found.';
            } catch (e) {
                return 'No matches found.';
            }
        }

        default:
            return `Error: Unknown tool "${name}". Available tools: ${toolDefinitions.map(t => t.name).join(', ')}`;
    }
}

module.exports = { toolDefinitions, executeTool };
