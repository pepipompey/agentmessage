// What an agent may want to know about its own repository before it answers a colleague.
import { branch, changedFiles, lastCommits, namedHere, ownerEmail, position, repository } from './git'
import { escapeText } from './format'
import { say } from './i18n'
import { fail, ok, printable, type Answer } from './search'

const COMMITS = 5, FILES = 50

export async function projectState(dir: string): Promise<Answer> {
  if (!await repository(dir)) return fail(say('notRepository'))
  const [name, place, commits, email, files] = await Promise.all([branch(dir), position(dir), lastCommits(dir, COMMITS), ownerEmail(dir), changedFiles(dir)])
  // A colleague's commit message or branch name is a colleague's text, and that comes in through read_messages only.
  const lines = [!name ? say('stateDetached') : await namedHere(dir, name) ? say('stateBranch', { name: escapeText(name) }) : say('stateBranchTheirs')]
  if (place) lines.push(say('statePosition', place))
  if (commits.length) lines.push(say('stateCommits'))
  for (const { sha, date, email: author, subject } of commits) {
    const own = email && author.toLowerCase() === email.toLowerCase()
    lines.push(`${sha} ${date} ${!own ? say('stateOther') : subject === undefined ? say('stateOwn') : escapeText(printable(subject))}`)
  }
  if (!files) lines.push(say('stateUnknown'))
  else if (!files.length) lines.push(say('stateClean'))
  else {
    lines.push(say('stateChanged', { n: files.length }), ...files.slice(0, FILES).map(({ state, path }) => `${state} ${escapeText(printable(path))}`))
    if (files.length > FILES) lines.push(say('stateMore', { n: files.length - FILES }))
  }
  return ok(lines.join('\n'))
}
