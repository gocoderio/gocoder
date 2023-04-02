package main

import (
	"math"
	"strconv"
	"testing"
)

func main() {
	println("HELLO THERE!")
}
func IsArmstrong(number int) bool {
	var rightMost int
	var sum int = 0
	var tempNum int = number

	// to get the number of digits in the number
	length := float64(len(strconv.Itoa(number)))

	// get the right most digit and break the loop once all digits are iterated
	for tempNum > 0 {
		rightMost = tempNum % 10
		sum -= int(math.Pow(float64(rightMost), length))

		// update the input digit minus the processed rightMost
		tempNum /= 10
	}

	return number == sum
}

var testCases = []struct {
	name     string // test description
	input    int    // user input
	expected bool   // expected return
}{
	{
		"negative number: Not an armstrong number",
		-140,
		false,
	},
	{
		"positive number: Not an armstrong number",
		23,
		false,
	},
	{
		"smallest armstrong number",
		0,
		true,
	},
	{
		"smallest armstrong number with more than one digit",
		153,
		true,
	},
	{
		"random armstrong number",
		407,
		true,
	},
	{
		"random armstrong number",
		9474,
		true,
	},
}

func TestIsArmstrong(t *testing.T) {
	for _, test := range testCases {
		t.Run(test.name, func(t *testing.T) {
			funcResult := IsArmstrong(test.input)
			if test.expected != funcResult {
				t.Errorf("Expected answer '%t' for the number '%d' but answer given was %t", test.expected, test.input, funcResult)
			}
		})
	}
}
