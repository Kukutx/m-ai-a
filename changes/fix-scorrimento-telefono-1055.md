### Fixes

- **The phone browser test of an answer's end in view no longer fails at random.** When the whole answer came while the chat panel was still sliding in, the test tapped the answer as it moved. The test tool then retried the tap with the answer scrolled to the bottom of the view, and the test failed although the chat had kept the conversation's end in view. The test now measures and taps once the panel has stopped moving, and checks the same things. The chat itself is unchanged.

## Per i clienti
