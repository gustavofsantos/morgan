//! The run's side of compaction: when to compact, and the summarizing request. What a compacted
//! request sends, and where it cuts, is [`crate::compaction`].

use futures_util::StreamExt;

use super::Loop;
use crate::{
    agent::{
        AgentEvent, AssistantItem, Compaction, Item, ProviderError, ProviderEvent, ProviderRequest,
        RunError, Settings,
    },
    compaction::{
        COMPACT_AT_PERCENT, SUMMARY_INSTRUCTIONS, cut, estimate, estimate_all, steps,
        summary_request,
    },
};

impl<E: FnMut(AgentEvent)> Loop<'_, E> {
    /// Compacts before a request that would pass the threshold: trims old tool output first, and
    /// summarizes only if that is not enough. Does nothing without a window, under the threshold,
    /// or when every step was already taken at this cut.
    pub(super) async fn compact(&mut self) -> Result<(), RunError> {
        let Some(window) = self.context_window else {
            return Ok(());
        };
        let limit = window * COMPACT_AT_PERCENT / 100;
        if self.context_estimate() <= limit {
            return Ok(());
        }
        let Some(cut) = cut(self.history, window) else {
            return Ok(());
        };
        let steps = steps(self.history, cut);
        if steps.trim {
            self.mark(cut, None)?;
            if self.context_estimate() <= limit {
                return Ok(());
            }
        }
        if !steps.summarize {
            return Ok(());
        }
        self.emit(AgentEvent::Compacting);
        let summary = self.summarize(cut).await.map_err(RunError::Compaction)?;
        self.mark(cut, Some(summary))
    }

    /// Stores a compaction marker; the next estimate starts from the items again.
    fn mark(&mut self, through: usize, summary: Option<String>) -> Result<(), RunError> {
        tracing::info!(
            through,
            summarized = summary.is_some(),
            "transcript compacted"
        );
        self.context = None;
        self.append(Item::Compaction(Compaction { through, summary }))
    }

    /// The next request's estimated size: the last request's reported size plus the items added
    /// since, or the whole request view when no request reported one.
    fn context_estimate(&self) -> u64 {
        match self.context {
            Some((size, len)) if len <= self.history.len() => {
                size + estimate_all(&self.history[len..])
            }
            _ => {
                let view = self
                    .view
                    .select(self.history, self.provider.connection_id());
                view.iter().map(|item| estimate(item)).sum()
            }
        }
    }

    /// Asks the session's model, with no tools, to summarize the items before `cut`. Its usage
    /// counts like any request's; its text is never streamed to the reader.
    async fn summarize(&mut self, cut: usize) -> Result<String, ProviderError> {
        let items = summary_request(self.history, cut, self.provider.connection_id());
        let history: Vec<&Item> = items.iter().collect();
        let settings = Settings {
            instructions: Some(SUMMARY_INSTRUCTIONS.to_owned()),
            ..self.settings.clone()
        };
        let mut events = self
            .provider
            .stream(ProviderRequest {
                history: &history,
                tools: &[],
                settings: &settings,
            })
            .await?;
        let mut summary = String::new();
        while let Some(event) = events.next().await {
            match event? {
                ProviderEvent::Item(AssistantItem::Text { text, .. }) => summary.push_str(&text),
                ProviderEvent::Usage(usage) => {
                    self.tokens = self.tokens.saturating_add(usage.total());
                    self.emit(AgentEvent::Usage(usage));
                }
                ProviderEvent::Completed if !summary.trim().is_empty() => return Ok(summary),
                ProviderEvent::Completed => break,
                _ => {}
            }
        }
        Err(ProviderError::new("the model returned no summary"))
    }
}
