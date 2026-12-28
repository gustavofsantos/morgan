//! A text field bound to a stored value: it saves on Enter or on leaving, and follows changes made
//! elsewhere without writing over what is being typed.

use gpui_kit::component::input::{InputEvent, InputState, TextareaState};
use gpui_kit::{App, AppContext, Context, Entity, SharedString, Subscription, Window};

/// The state of one bound field.
pub struct Field<S> {
    input: Entity<S>,
    stored: SharedString,
}

macro_rules! bound {
    ($state:ty, $enter_saves:expr) => {
        impl Field<$state> {
            pub fn input(&self) -> &Entity<$state> {
                &self.input
            }

            /// Takes the stored value again. The text changes only when the stored value did.
            pub fn load(&mut self, value: &str, window: &mut Window, cx: &mut App) {
                if value != self.stored.as_ref() {
                    self.reset(value, window, cx);
                }
            }

            /// Shows the stored value of another thing, dropping what was typed.
            pub fn reset(&mut self, value: &str, window: &mut Window, cx: &mut App) {
                self.stored = SharedString::from(value.to_owned());
                let value = self.stored.clone();
                self.input
                    .update(cx, |input, cx| input.set_value(value, window, cx));
            }

            /// What was typed, when it differs from what is stored.
            #[must_use]
            pub fn edited(&self, cx: &App) -> Option<String> {
                let typed = self.input.read(cx).value();
                (typed != self.stored).then(|| typed.to_string())
            }

            /// What was typed and not stored, which from now counts as stored: the next look
            /// at the stored value does not undo it.
            pub fn take(&mut self, cx: &App) -> Option<String> {
                let typed = self.edited(cx)?;
                self.stored = SharedString::from(typed.clone());
                Some(typed)
            }

            /// Calls `save` when the person is done with the field.
            pub fn on_commit<V: 'static>(
                &self,
                window: &Window,
                cx: &mut Context<V>,
                save: impl Fn(&mut V, &mut Window, &mut Context<V>) + 'static,
            ) -> Subscription {
                cx.subscribe_in(&self.input, window, move |view, _, event, window, cx| {
                    let done = match event {
                        InputEvent::Blur => true,
                        InputEvent::PressEnter { .. } => $enter_saves,
                        InputEvent::Change | InputEvent::Focus => false,
                    };
                    if done {
                        save(view, window, cx);
                    }
                })
            }
        }
    };
}

bound!(InputState, true);
bound!(TextareaState, false);

/// A one-line field.
pub fn line(placeholder: &'static str, window: &mut Window, cx: &mut App) -> Field<InputState> {
    Field {
        input: cx.new(|cx| InputState::new(window, cx).placeholder(placeholder)),
        stored: SharedString::default(),
    }
}

/// A field of several lines that grows with its text.
pub fn area(placeholder: &'static str, window: &mut Window, cx: &mut App) -> Field<TextareaState> {
    grown(placeholder, 3, window, cx)
}

/// The same, one line tall until more is written: a place to say something.
pub fn composer(
    placeholder: &'static str,
    window: &mut Window,
    cx: &mut App,
) -> Field<TextareaState> {
    grown(placeholder, 1, window, cx)
}

/// A field for a whole text, which takes the height it is given and scrolls.
pub fn manuscript(
    placeholder: &'static str,
    window: &mut Window,
    cx: &mut App,
) -> Field<TextareaState> {
    Field {
        input: cx.new(|cx| TextareaState::new(window, cx).placeholder(placeholder)),
        stored: SharedString::default(),
    }
}

fn grown(
    placeholder: &'static str,
    rows: usize,
    window: &mut Window,
    cx: &mut App,
) -> Field<TextareaState> {
    Field {
        input: cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(rows, 16)
                .placeholder(placeholder)
        }),
        stored: SharedString::default(),
    }
}
