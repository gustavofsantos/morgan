import type { Command, Project, ProjectInit, ProjectPatch, Written } from '@morgan/protocol'

type Run = <T>(command: Command) => Promise<T>

/** Typed project commands. A project holds links: repositories, agents and items. */
export class Projects {
  constructor(private readonly run: Run) {}

  list(): Promise<Project[]> {
    return this.run({ cmd: 'listProjects' })
  }

  create(project: ProjectInit): Promise<Written<Project>> {
    return this.run({ cmd: 'createProject', args: { project } })
  }

  /** Renames it, or replaces a list of links. */
  update(project: string, patch: ProjectPatch): Promise<Written<Project>> {
    return this.run({ cmd: 'updateProject', args: { project, patch } })
  }

  archive(project: string): Promise<Written<Project>> {
    return this.run({ cmd: 'archiveProject', args: { project } })
  }
}
