// What the RNN visualizer's small network was trained on (scripts/train_rnn.mjs). Each line is one sequence that
// starts from h₀ = 0. The cat/dog pairs make memory matter: after "on the " only the animal named at the start
// says whether "mat" or "log" comes next.
export const CORPUS = [
    'the cat sat on the mat.',
    'the dog sat on the log.',
    'the cat ate the rat.',
    'the dog ate the hog.',
    'hello world.',
    'abcabcabcabc.',
];
export const VOCAB = ' .abcdeghlmnorstw';
export const HIDDEN = 16;
