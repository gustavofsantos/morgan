//! One entry point for shells: a [`Command`] in, its JSON result out.

use morgan_protocol::Command;
use serde::Serialize;
use serde_json::Value;

use crate::diagram::NewDiagram;
use crate::edge::EdgeInit;
use crate::{Core, CoreError, Ctx};

impl Core {
    pub fn execute(&mut self, ctx: &Ctx, command: Command) -> Result<Value, CoreError> {
        match command {
            Command::ListBoards => json(self.list_boards(ctx)),
            Command::CreateBoard { title, layout } => json(self.create_board(ctx, &title, layout)),
            Command::RenameBoard { board, title } => json(self.rename_board(ctx, &board, &title)),
            Command::ArchiveBoard { board } => {
                json(self.archive(ctx, &morgan_protocol::Address::board(&board)))
            }
            Command::OpenBoard { board } => json(self.open_board(ctx, &board)),
            Command::Read { uri } => json(self.read(ctx, &uri)),
            Command::CreateNote { board, note } => json(self.create_note(ctx, &board, note)),
            Command::UpdateNote { note, patch } => json(self.update_note(ctx, &note, patch)),
            Command::CreateLine { board, from, to } => {
                json(self.create_line(ctx, &board, &from, &to))
            }
            Command::MoveNote {
                note,
                column,
                index,
            } => json(self.move_note(ctx, &note, &column, index)),
            Command::SendNote { note, board } => json(self.send_note(ctx, &note, &board)),
            Command::AddColumn { board, name, index } => {
                json(self.add_column(ctx, &board, &name, index))
            }
            Command::UpdateColumn {
                board,
                column,
                patch,
            } => json(self.update_column(ctx, &board, &column, patch)),
            Command::MoveColumn {
                board,
                column,
                index,
            } => json(self.move_column(ctx, &board, &column, index)),
            Command::RemoveColumn { board, column, to } => {
                json(self.remove_column(ctx, &board, &column, to.as_deref()))
            }
            Command::Archive { uri } => json(self.archive(ctx, &uri)),
            Command::AddAddendum { note, text } => json(self.add_addendum(ctx, &note, &text)),
            Command::RemoveAddendum { addendum } => json(self.remove_addendum(ctx, &addendum)),
            Command::Undo { change } => json(self.undo(ctx, &change)),
            Command::Revert { changes } => json(self.revert(ctx, &changes)),
            Command::ListWorks => json(Ok::<_, CoreError>(self.works(ctx))),
            Command::Search { query, board } => json(self.search(ctx, &query, board.as_deref())),
            Command::Previews => json(self.previews(ctx)),
            Command::Recents => json(self.recents(ctx)),
            Command::Settings => json(self.settings(ctx)),
            Command::Export => json(self.export(ctx)),
            other => self.execute_more(ctx, other),
        }
    }

    /// The mailbox commands, then the diagram ones.
    fn execute_more(&mut self, ctx: &Ctx, command: Command) -> Result<Value, CoreError> {
        match command {
            Command::ListAgents => json(self.list_agents(ctx)),
            Command::CreateAgent { agent } => json(self.create_agent(ctx, agent)),
            Command::UpdateAgent { agent, patch } => json(self.update_agent(ctx, &agent, patch)),
            Command::RemoveAgent { agent } => json(self.remove_agent(ctx, &agent)),
            Command::ListThreads { agent } => json(self.list_threads(ctx, agent.as_deref())),
            Command::OpenThread { thread } => json(self.open_thread(ctx, &thread)),
            Command::PostMessage {
                agent,
                thread,
                subject,
                body,
            } => json(self.post_message(
                ctx,
                crate::Post {
                    agent,
                    thread,
                    subject,
                    body,
                },
            )),
            Command::ForwardThread {
                thread,
                agent,
                note,
            } => json(self.forward_thread(ctx, &thread, &agent, &note)),
            Command::ResolveThread { thread, resolved } => {
                json(self.resolve_thread(ctx, &thread, resolved))
            }
            Command::ListProjects => json(self.list_projects(ctx)),
            Command::CreateProject { project } => json(self.create_project(ctx, project)),
            Command::UpdateProject { project, patch } => {
                json(self.update_project(ctx, &project, patch))
            }
            Command::ArchiveProject { project } => json(self.archive_project(ctx, &project)),
            other => self.execute_diagram(ctx, other),
        }
    }

    /// The diagram commands. [`execute`](Self::execute) sends only these here.
    fn execute_diagram(&mut self, ctx: &Ctx, command: Command) -> Result<Value, CoreError> {
        match command {
            Command::CreateDiagram {
                board,
                title,
                purpose,
                template,
                x,
                y,
            } => json(self.create_diagram(
                ctx,
                NewDiagram {
                    board,
                    title,
                    purpose,
                    template,
                    x,
                    y,
                },
            )),
            Command::UpdateDiagram { diagram, patch } => {
                json(self.update_diagram(ctx, &diagram, patch))
            }
            Command::EditNotation { diagram, change } => {
                json(self.edit_notation(ctx, &diagram, change))
            }
            Command::EnterDiagram {
                note,
                diagram,
                node_type,
            } => json(self.enter_diagram(ctx, &note, &diagram, &node_type)),
            Command::LeaveDiagram { note } => json(self.leave_diagram(ctx, &note)),
            Command::CreateMember { diagram, member } => {
                json(self.create_member(ctx, &diagram, member))
            }
            Command::CreateEdge {
                diagram,
                from,
                to,
                edge_type,
                arrow,
                label,
            } => json(self.create_edge(
                ctx,
                EdgeInit {
                    diagram,
                    from,
                    to,
                    edge_type,
                    arrow,
                    label,
                },
            )),
            Command::UpdateEdge { edge, patch } => json(self.update_edge(ctx, &edge, patch)),
            Command::DiagramApply {
                diagram,
                revision,
                batch,
            } => json(self.diagram_apply(ctx, &diagram, revision, batch)),
            Command::ChangeConflicts { changes } => json(self.conflicts(ctx, &changes)),
            _ => unreachable!("execute sends only diagram commands here"),
        }
    }
}

fn json(result: Result<impl Serialize, CoreError>) -> Result<Value, CoreError> {
    result.map(|value| crate::items::to_value(&value))
}
