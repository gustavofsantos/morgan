#!/bin/sh
# Stands in for claude and cursor-agent: notes how it was called where it runs, and answers with
# the first line of its task. Some tasks make it fail or hang.
input=$(cat)
printf '%s\n' "$*" >> calls.log
case "$input$*" in
    *"sleep please"*) sleep 30 ;;
    *"fail please"*) echo "no luck" >&2; exit 1 ;;
esac
if [ -n "$input" ]; then
    printf 'answered: %s\n' "$(printf '%s\n' "$input" | sed -n 2p)"
else
    echo answered
fi
