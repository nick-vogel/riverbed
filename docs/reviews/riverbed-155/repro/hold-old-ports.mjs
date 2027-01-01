// Holds the seven old fixture ports until it is stopped, as a second worktree's gates would.
import { createServer } from 'node:net'

for (const port of [39281, 39282, 39284, 39285, 39286, 39288, 39291]) {
  const server = createServer((socket) => socket.destroy())
  server.on('error', (error) => {
    console.error(`${port}: ${error.code}`)
    process.exit(1)
  })
  server.listen(port, '127.0.0.1', () => console.log(`holding ${port}`))
}
