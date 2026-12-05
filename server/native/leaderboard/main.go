// A local, one-shot compute worker. No network, database, credentials or user IDs.
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
)

const (
	maxInputBytes = 4 * 1024 * 1024
	maxUsers      = 10000
	maxRecords    = 100000
	days          = 7
)

type activity struct {
	Focus [][]int `json:"focus"`
	Tasks [][]int `json:"tasks"`
}

type request struct {
	Version int        `json:"version"`
	Users   []activity `json:"users"`
}

type score struct {
	Score          int `json:"score"`
	FocusMinutes   int `json:"focusMinutes"`
	CompletedTasks int `json:"completedTasks"`
}

type response struct {
	Version int     `json:"version"`
	Scores  []score `json:"scores"`
}

func calculate(input request) (response, error) {
	if input.Version != 1 || input.Users == nil || len(input.Users) > maxUsers {
		return response{}, errors.New("invalid request")
	}
	output := response{Version: 1, Scores: make([]score, len(input.Users))}
	records := 0
	for i, user := range input.Users {
		records += len(user.Focus) + len(user.Tasks)
		if records > maxRecords {
			return response{}, errors.New("record limit exceeded")
		}
		var focus, taskXP, completed [days]int
		for _, row := range user.Focus {
			if len(row) != 2 || row[0] < 0 || row[0] >= days || row[1] < 0 || row[1] > 180 {
				return response{}, errors.New("invalid focus record")
			}
			day := row[0]
			focus[day] = min(360, focus[day]+row[1])
		}
		for _, row := range user.Tasks {
			if len(row) != 2 || row[0] < 0 || row[0] >= days || (row[1] != 15 && row[1] != 18 && row[1] != 22) {
				return response{}, errors.New("invalid task record")
			}
			day := row[0]
			awarded := min(row[1], 100-taskXP[day])
			if awarded > 0 {
				taskXP[day] += awarded
				completed[day]++
			}
		}
		for day := 0; day < days; day++ {
			output.Scores[i].FocusMinutes += focus[day]
			output.Scores[i].Score += focus[day] + min(taskXP[day], focus[day]/4)
			output.Scores[i].CompletedTasks += completed[day]
		}
	}
	return output, nil
}

func run(in io.Reader, out io.Writer) error {
	data, err := io.ReadAll(io.LimitReader(in, maxInputBytes+1))
	if err != nil || len(data) > maxInputBytes {
		return errors.New("invalid input size")
	}
	var input request
	// Unmarshal rejects trailing JSON. Decode separately to reject unknown fields.
	if !json.Valid(data) {
		return errors.New("invalid JSON")
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		return errors.New("invalid request")
	}
	result, err := calculate(input)
	if err != nil {
		return err
	}
	return json.NewEncoder(out).Encode(result)
}

func main() {
	if err := run(os.Stdin, os.Stdout); err != nil {
		// Never echo input or decoder errors, even when malformed.
		fmt.Fprintln(os.Stderr, "leaderboard worker rejected request")
		os.Exit(1)
	}
}
