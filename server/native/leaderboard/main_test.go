package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestCapsAndOrder(t *testing.T) {
	user := activity{
		Focus: [][]int{{0, 180}, {0, 180}, {0, 180}, {1, 61}},
		Tasks: [][]int{{0, 22}, {0, 22}, {0, 22}, {0, 22}, {0, 22}, {0, 15}, {1, 18}, {2, 15}},
	}
	got, err := calculate(request{Version: 1, Users: []activity{user, {}}})
	if err != nil {
		t.Fatal(err)
	}
	want := score{Score: 526, FocusMinutes: 421, CompletedTasks: 7}
	if got.Scores[0] != want || got.Scores[1] != (score{}) {
		t.Fatalf("unexpected scores: %+v", got.Scores)
	}
}

func TestMalformedInput(t *testing.T) {
	for _, input := range []string{
		`{}`, `{"version":2,"users":[]}`, `{"version":1,"users":null}`,
		`{"version":1,"users":[],"unknown":1}`, `{"version":1,"users":[]} {}`,
		`{"version":1,"users":[{"focus":[[7,1]]}]}`,
		`{"version":1,"users":[{"focus":[[0,181]]}]}`,
		`{"version":1,"users":[{"focus":[[0]]}]}`,
		`{"version":1,"users":[{"tasks":[[0,19]]}]}`,
		strings.Repeat(" ", maxInputBytes+1),
	} {
		var out bytes.Buffer
		if err := run(strings.NewReader(input), &out); err == nil || out.Len() != 0 {
			t.Fatal("invalid request produced output")
		}
	}
}

func TestLimits(t *testing.T) {
	for _, input := range []request{
		{Version: 1, Users: make([]activity, maxUsers+1)},
		{Version: 1, Users: []activity{{Focus: make([][]int, maxRecords+1)}}},
	} {
		if _, err := calculate(input); err == nil {
			t.Fatal("limit not applied")
		}
	}
}
