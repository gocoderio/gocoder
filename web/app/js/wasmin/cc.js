// Set DEBUG to true to log what the page is doing to the browser console.
var DEBUG = false
function debugLog(...args) { if (DEBUG) console.log(...args) }

// The static demo on Cloudflare Pages has no /ai endpoint, so the Help box and
// "explain this line" (click a line number) are turned off. Set to true once /ai works.
var AI_ENABLED = false

var start
var editor
var fromEditor=false
var aiString=""
let originalPos

  function getLineAndCharPos(cursorPosition,str) {   
    let lines = str.split("\n");
    let originalLine = cursorPosition.line;
    let originalCh = cursorPosition.ch;
    if(lines.length > 1) {
        //no need to include originalCh here because we are replacing the entire line
        return {line: lines.length  + originalLine, ch: lines[lines.length - 1].length};
    }
    return {line: originalLine, ch: str.length + originalCh};
  }



 //for some reason, the word handle needs to be in the function name
async function handleFindBugs(){
    var comment=editor.getValue()
    debugLog("findBugss:: comment=",comment)
    try {
        // check navigation bar to see if we are localhost or not
        var aiString = "TESTING from localhost to see if this works. Need more text to see a longer message. Need more text to see a longer message. Need more text to see a longer message. Need more text to see a longer message. Need more text to see a longer message. Need more text to see a longer message. Need more text to see a longer message. Need more text to see a longer message. Need more text to see a longer message."
        if (window.location.hostname !== "localhost") {
            if (comment.length > 40) {
                //TODO - would be good to check the syntax of the code before sending it to the AI
                
                //do a real AI lookup
                const res = await fetch("https://gocoder.io/ai?q=" + encodeURIComponent("Find the bug in this Go program: " + comment));
                aiString = await res.text();
            }else{
                aiString = "Please enter a longer program. The AI needs more text to work with."
            }
        }
        debugLog("findBugs: aiString=", aiString, "word count=", aiString.split(" ").length);
        aiPopup(aiString)
    } catch (error) {
        console.error(error);
    }
}
function resetQuestionBox(){
    document.getElementById("answer-row").innerHTML="" //clear the answer
    document.getElementById("question").rows=2
    document.getElementById("first-row").style.display="block"
    debugLog("clear the answer")
    lastAnswer=""
    lastQuestion=""
}

var lastAnswer=""
var lastQuestion=""
async function handleQuestion(level,question){
    debugLog("_______________________HQ__________________________")
if(question.startsWith("import \"")){

    return
}

    selectedLevel = level; //beginner, advanced, from wasm_fs.js 
    if (lastAnswer==""){
        question="I am "+level+" level programmer and have a question about this Go program:"+ editor.getValue() +"\nQuestion: "+question
    }else{
        question=lastQuestion+"\nAnswer:"+lastAnswer+ "\nQuestion: "+question
    }
    debugLog("handleAiQuestion:: question=",question)
    debugLog("^^^")
    
    try {
        // check navigation bar to see if we are localhost or not
        var aiString = "TESTING "+level+" from localhost to see if this works. Need more text to see a longer message. OK, now we have enough text to see how it will look.OK, now we have enough text to see how it will look.OK, now we have enough text to see how it will look.OK, now we have enough text to see how it will look.OK, now we have enough text to see how it will look.OK, now we have enough text to see how it will look.OK, now we have enough text to see how it will look.OK, now we have enough text to see how it will look.OK, now we have enough text to see how it will look."
        if (window.location.hostname !== "localhost") {
            if (question.length > 40) {
                //TODO - would be good to check the syntax of the code before sending it to the AI
                document.getElementById('askButton').innerHTML = '<img src="img/gear.gif" style="width: 16px; height: 16px;" />'; //spinner
                //do a real AI lookup
                const res = await fetch("https://gocoder.io/ai?q=" + encodeURIComponent(question));
                aiString = await res.text();
                aiString = aiString.trim()
                document.getElementById('askButton').innerHTML = "Ask";//clear spinner

                debugLog("handleQuestion:: aiString=["+aiString+"]")
                lastAnswer=aiString
                lastQuestion=question
            }else{
                aiString = "Please enter a longer program. The AI needs more text to work with."
            }
        }
        
        aiPopup(aiString)
    } catch (error) {
        console.error(error);
    }
}

function showAnswerAndForm(aiString){

// Create the textarea element
const questionTextarea = document.createElement('textarea');
questionTextarea.rows = 2;
questionTextarea.style.cssText = 'padding-top:5px;vertical-align:middle;width:395px';
questionTextarea.type = 'text';
questionTextarea.id = 'question';
questionTextarea.autocorrect = 'off';

var qa=document.getElementById("question-row")
if (qa){
    qa.replaceChild(questionTextarea,document.getElementById("question"))
}else{
    debugLog("showAnswerAndForm:: qa is null")
}
// Create the "Ask" button
const askButton = document.createElement('button');
askButton.type = 'button';
askButton.id = 'askButton';
askButton.style.width = '50px';

askButton.textContent = 'Ask';

// Attach the event listener to the new "Ask" button
askButton.addEventListener('click', function () {
    //askButton
    debugLog("call handleQuestion")
    handleQuestion(selectedLevel, questionTextarea.value);
});


document.getElementById("button-row").replaceChild(askButton,document.getElementById("askButton"))

// Append elements to the container div

// Replace the content of the modalAnswer element

document.getElementById("answer-row").innerHTML=aiString


}
function aiPopup(aiString){
    rightResizeOutputHeight() //this is to set the bottom of the modal conatoner on the line
       
    document.getElementById("modal-container").style.display='block'
    
    document.getElementById("first-row").style.display='none'
    showAnswerAndForm(aiString)

    modalButton = document.getElementById("modal-button")
    modalButton.value = "Close"
    modalButton.style.visibility = "visible"
}

$(document).ready(function(){
    var codeText = $(".codemirror-textarea")[0];
    editor = CodeMirror.fromTextArea(codeText, {
        lineNumbers : true,
        //theme: "dracula", //themes don't work yet
        matchBrackets: true,
        indentUnit: 2,
        tabSize: 2,
        indentWithTabs: true,
        //highlightSelectionMatches: {showToken: /\w/, annotateScrollbar: true},
        mode: {name: "go", globalVars: true},
        showReplace: true, // Enable the "Replace" button
        //extraKeys: { "Ctrl-F": "findPersistent" }
        //openDialog: {bottom: true},
        //extraKeys: {'Alt-F': 'findPersistent'}
    });
    // Without the word code: password managers take such a field for one for a login code.
    editor.getInputField().setAttribute('aria-label', 'Go source editor')
    editor.getInputField().setAttribute('autocomplete', 'off')
    // Text of the lesson that is dragged over the editor, often by accident, must not end up in
    // the code. A code example may be dragged there.
    let lessonDragged = false
    document.addEventListener('dragstart', function (event) {
        const from = event.target.nodeType === Node.ELEMENT_NODE ? event.target : event.target.parentElement
        lessonDragged = Boolean(from && from.closest('#readme') && !from.closest('pre'))
    }, true)
    document.addEventListener('dragend', function () { lessonDragged = false }, true)
    for (const name of ['dragenter', 'dragover', 'drop']) {
        editor.on(name, function (cm, event) {
            if (!lessonDragged) return
            event.codemirrorIgnore = true
            if (name === 'drop') event.preventDefault()
        })
    }
    editor.on('gutterClick', async function(cm, lineNumber, gutter) {
        if (!AI_ENABLED) return
        if (gutter === 'CodeMirror-linenumbers') {
            var line=cm.getLine(lineNumber)
            var data=line
            if (line.startsWith("func ")){
                data=extractBlock(cm.getValue(),line) //line is the prefix to search
            }
            returnAll=true //return the entire message
           
            //https://icons8.com/preloaders/en/search/gear 
            const lineNumberElement = cm.display.lineDiv.getElementsByClassName('CodeMirror-linenumber')[lineNumber];
            if (lineNumberElement) {
                debugLog("start lineNumberElement=",lineNumberElement)
                lineNumberElement.innerHTML = '<img src="img/gear-999.gif" style="width:30px; height: 30px;margin-top:-5px;" />'; //spinner
            }

            ai=await getAiString("What does this Go code do? ", data,returnAll)
            aiPopup(ai)
            if (lineNumberElement) {
                debugLog("stop lineNumberElement=",lineNumber)
                lineNumberElement.innerHTML = lineNumber+1; //revert back to line number
            }
        }
    });

    parent=document.querySelector('.CodeMirror-code')
    parent.addEventListener('mouseover', function(event) {
        const element = event.target.closest('.CodeMirror-linenumber');
        if (element) {
            const startsWithInteger = /^\d/.test(element.innerHTML);
            if(startsWithInteger){
                //only want to run this if we are not spinning the gear.gif
                element.setAttribute("rowNumber", element.innerHTML)
                row=element.getAttribute("rowNumber")-1
                endRow=findEndRowOfCodeBlock(editor.getValue(),row)
                if (endRow>0 && (endRow-row >1 || editor.getLine(endRow).length>3)){
                    //we skip the first line for now because it is just the package main


                    element.innerHTML='🤔';
                    element.style.cursor = "pointer";
                    editor.markText({line: row, ch: 0}, {line: endRow, ch: editor.getLine(endRow).length}, {className: "highlight"});
                }
            }
        }
    });
    parent.addEventListener('mouseout', function(event) {
        if (event.fromElement.innerHTML=='🤔'){
            event.fromElement.innerHTML=event.fromElement.getAttribute("rowNumber") //remove the question emoji and put the row number back
        }
        const marks = editor.getAllMarks();
        for (let i = 0; i < marks.length; i++) {
            if (marks[i].className === "highlight") {
                marks[i].clear();
            }
        }
    });

    editor.on("keydown", async function (cm, event) {
        rowNumber = editor.getCursor().line;
        

        let lineHandle = editor.getLineHandle(rowNumber);
        editor.removeLineClass(lineHandle, 'wrap', 'red'); //cleanup,clear red highlight from prior run of buggy code
        editor.removeLineClass(lineHandle, 'wrap', 'grey'); //cleanup,clear grey highlight from prior run of buggy code
        let lineNo=editor.getCursor().line
        let ch=editor.getCursor().ch
        let line = editor.getLine(lineNo)
        debugLog("line.length=",line.length,"ch=",ch)
        /*    
        if (event.keyCode == 9 && aiString.length>0){
            //tab key - aiString will only get set for pro users
            event.preventDefault();
            //line=editor.getCursor().line
            //ch=editor.getCursor().line
            let oPos = {line: line, ch: ch};
            let endingPos=getLineAndCharPos(oPos,aiString)
            debugLog("KEEP ai suggestion: tab key aiString=",aiString,endingPos)
            cm.setCursor(endingPos);
            aiString="" //reset
        }else if(aiString.length>0){
            //any other key - aiString will only get set for pro users
            //clear ai suggestion if user does not hit tab key
            debugLog("clear ai suggestion aiString.length=",aiString.length,"cm.getCursor",cm.getCursor())
            //line=editor.getCursor().line
            //ch=editor.getCursor().line
            debugLog("clear ai suggestion aiString.length=",aiString.length,"line=",line,"ch=",ch)
            let oPos = {line: line, ch: ch};
            endingPos=getLineAndCharPos(oPos,aiString)
            debugLog("clear ai = getLineAndCharPos(aiString)=endingPos",aiString,endingPos)
            cm.replaceRange("", originalPos,endingPos)
            aiString="" //reset
            cm.setCursor(originalPos);
        }else */ 
        if(event.keyCode == 9 && /\S/.test(editor.getLine(line)) && ch==line.length){
            //&& editor.getLine(editor.getCursor().line).startsWith("func ")){
            //tab key
            //and checks for non-blank characters in the line (we don't ai search tabs for line indents in blank lines)
            //and the cursor is at the end of the line
            event.preventDefault();

            const startPos = { line: 0, ch: 0 };
            const endPromptPos = { line: lineNo, ch: editor.getLine(lineNo).length };
            let code = editor.getRange(startPos, endPromptPos);



           

            returnAll=false //we just want the function block back
            //document.getElementById('askButton').innerHTML = '<img src="img/gear.gif" style="width: 16px; height: 16px;" />'; //spinner

            const lineNumberElement = cm.display.lineDiv.getElementsByClassName('CodeMirror-linenumber')[lineNo];
            if (lineNumberElement) {
                lineNumberElement.innerHTML = '<img src="img/gear-999.gif" style="width:30px; height: 30px;margin-top:-5px;" />'; //spinner
            }

            let ai = await getAiString("Complete the function in Go: ",code,true) //true means return everything
            addNewline=false
            if (ai[0] === '\n') {
                addNewline=true //save this for after the regex that removes blank lines because we need to keep the first one
            }
            ai = ai.replace(/^\s*[\r\n]/gm, ''); //append question line to ai answer and remove blank lines
            //const lastLineNo = editor.lineCount() - 1;

            if(addNewline) {
                // && lineNo === lastLineNo){
                ai = "\n"+ai 
                debugLog("added newline at the top")
            }

            if (lineNumberElement) {
                debugLog("stop lineNumberElement=",lineNo)
                lineNumberElement.innerHTML = lineNo+1; //revert back to line number
            }
            debugLog("ai=",ai)
            
            ch=editor.getCursor().ch

            endingPos=getLineAndCharPos(endPromptPos,ai)
            
            editor.replaceRange(ai+"\n", endPromptPos,{line: lineNo+1, ch: 0});
            debugLog("EDITOR, ai.length=",ai.length,"endPromptPos=",endPromptPos,"endingPos=",endingPos)
        }

        if (event.keyCode == 13) {
            //13 is enter key. control-key command-enter / command-return to run the code. escape key to close the file menu
            var char = (event.metaKey || event.ctrlKey ? '⌘-' : '') + String.fromCharCode(event.keyCode) //keycode mapping keymap command-enter in the editor so the meta-enter key to call runner
                debugLog('char='+char+' keyConde='+event.keyCode+' char[0]='+char.charCodeAt(0)+' char[1]='+char.charCodeAt(1)+"char[2]="+char.charCodeAt(2)+"char.len="+char.length)
            if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == '\r' && event.shiftKey ){
            //with shift key means to run test
            debugLog("----------------------------")
            debugLog("call gorunner test!!"+event.keyCode)
            event.preventDefault() //or the editor adds a line
            runner("test")
            }else if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == '\r'){
            debugLog("----------------------------")
            debugLog("call gorunner run!!"+event.keyCode)
            event.preventDefault() //or the editor adds a line
            document.querySelector('#output').innerHTML = '' //kludge to clear the output before starting- would be better to get this working in the runner function
            runner("run")
            }
        }else if (event.keyCode == 83){
            //116='s' 83=S
            var char = (event.metaKey ? '⌘-' : '') + String.fromCharCode(event.keyCode)
            debugLog('char='+char+' keyConde='+event.keyCode+' char[0]='+char.charCodeAt(0)+' char[1]='+char.charCodeAt(1)+"char[2]="+char.charCodeAt(2)+"char.len="+char.length)
            if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == 'S'){
            event.preventDefault();
            debugLog("----------------------------")
            debugLog("call gorunner save!!"+event.keyCode)
            //save file
            saveFile()

            }
        }else if (event.keyCode == 37 && editor.getCursor().line==0 && editor.getCursor().ch==0) {
            //if cursor is in top left corner and user presses left arrow, then go back to the file menu
        
            showFiles(); //show the file menu on the left (first time it will be hidden)
            fromEditor=true
        }else if (
            !((event.ctrlKey) || (event.metaKey))&&
            (event.keyCode >= 65 && event.keyCode <= 90) || 
            (event.keyCode >= 97 && event.keyCode <= 122) || 
            (event.keyCode >= 46 && event.keyCode <= 57)
            ||(event.keyCode == 190)
        ) {
            CodeMirror.commands.autocomplete(cm, null, {completeSingle: false});
        }
    });  
    
    //////////////////
    // CodeMirror editor for cleaning up coloring a buggy line red bug after it is fixed
    editor.on('change', (cm, changeObj) => {
        if (changeObj.origin !== 'setValue') fileStore.typed() //setValue is the page opening a file
       //if (changeObj && changeObj.from && changeObj.from.line) {
        let lineHandle = editor.getLineHandle(changeObj.from.line);
        editor.removeLineClass(lineHandle, 'wrap', 'highlight-line');  
        //}
    });

    // Bind the search function to a button click event
}); //end OnReady




async function getAiString(prompt,comment,returnAll=false){ 
    comment = comment.trim();
    const encodedComment=encodeURIComponent(prompt+comment) //should include space after the prompt
    var aiString=`Example message (only for localhost testing): func swap(x, y string) (string, string) { return y, x } This Go code defines a function named "main" and defines a function named "swap". The main function calls the swap function, passing in two strings, "hello" and "world". The swap function then swaps the two strings and returns them. Finally, the main function prints out the two strings, in their swapped order, "world hello".`
    if (window.location.hostname !== "localhost"){
        aiString=await fetch("https://gocoder.io/ai?q="+encodedComment).then(res => res.text())
    }
    debugLog("aiString=",aiString)
  

    if(returnAll) return aiString //return the whole string

    return extractBlock(aiString,comment) //return just the block of code that matches the comment
}
// str is the whole file in a string, prefix is the comment to match like "func echo(s string) string"
// func blocks end with a }
function extractBlock(str, prefix) {
    const lines = str.split('\n');
    let output = '';
  
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      debugLog("line=",line)
      const lineStripped = line.replace(/\s+/g, ''); //strip whitespace
      const prefixStripped = prefix.replace(/\s+/g, ''); //strip whitespace funcreverseString(sstring)string
      if (lineStripped.startsWith(prefixStripped)) {
        debugLog("x")
        output += line+"\n"
      } else if (output && line.startsWith('}')) {
        output += line +"\n"
        debugLog("y")
        break;
      } else if (output) {
        debugLog("z")
        output += line +"\n"
      } 
    }
    return output;
}
function findEndRowOfCodeBlock(str, startingRow) {
    
    const lines = str.split('\n');
    if (lines[startingRow].startsWith('import (') || lines[startingRow].startsWith('package ')) {
        // we don't want to do ai lookup on this string fragment
        var skip=-1
        return skip;
    }
    if (!lines[startingRow].startsWith('func ')) {
        return startingRow;
    }
    for (let i = startingRow; i < lines.length; i++) {
       
      if (lines[i].startsWith('}')) {
    
        return i
      } 
    }
    return startingRow;
}


document.onkeydown = function(evt) {

    if (event.keyCode == 27 ) {
        //esc-key escape key to toggle the file menu
        toggleNavigation(); //show the file menu on the left (first time it will be hidden)
    }
    if (document.activeElement.className=="leftColumn") {
        if (event.keyCode == 38 ) {
            //up-key to move up the file menu
            event.preventDefault();
            lastButton=document.getElementById('fileDirs').getElementsByTagName('button').length-1
            activeButton=findActiveButton()
            debugLog("activeButton="+activeButton+" lastButton="+lastButton)
            nextActiveButton=activeButton-1
            if (nextActiveButton>lastButton || nextActiveButton<0) {
                nextActiveButton=lastButton //wrap around to the top (the indexOf will also return -1 if not found)
            }
            document.getElementById('fileDirs').getElementsByTagName('button')[nextActiveButton].focus()    

        }else if (event.keyCode == 40 ) {
            //ArrowDown down-key to move down the file menu
            event.preventDefault();
            lastButton=document.getElementById('fileDirs').getElementsByTagName('button').length-1
            activeButton=findActiveButton()
            nextActiveButton=activeButton+1
            debugLog("activeButton="+activeButton+" lastButton="+lastButton+" nextActiveButton="+nextActiveButton)
            if (nextActiveButton>lastButton || nextActiveButton<0) {
                nextActiveButton=0 //wrap around to the top (the indexOf will also return -1 if not found)
            }
            document.getElementById('fileDirs').getElementsByTagName('button')[nextActiveButton].focus()    
        }else if (event.keyCode == 37) {
            //ArrowBack left-key to move back down the file menu closer to /home (left arrow)
            event.preventDefault();
            debugLog("AA")
            if (fromEditor) {
                debugLog("BB")
                buttonName=document.getElementById("fileName").innerHTML
                debugLog("FUNC cc.js here currentPath",currentPath,",",buttonName)
                pathOpen(currentPath,buttonName,false) //may need to change this back to true for better arrow key flow
                showFiles()
                fromEditor=false
            }else{
                debugLog("CC")
                arr = currentPath.split("/")
                buttonName=arr[arr.length-1]
                
                debugLog("FUNC cc.js here backPath",backPath,"currentPath",currentPath,"buttonName=",buttonName)
                pathOpen(backPath,buttonName,false)  //may need to change this back to true for better arrow key flow
            }
            debugLog("DD")


        }else if (event.keyCode == 39 ) {
            //ArrowForward right-key to move forward up the file menu closer to the files at the end (right arrow), same effect as a click or enter key
            event.preventDefault();
            document.activeElement.click()
        }
    }
}

function findActiveButton() {
    //find the index of the active button in the file menu
    for (i=0;i<document.getElementById('fileDirs').getElementsByTagName('button').length;i++) {
        if (document.getElementById('fileDirs').getElementsByTagName('button')[i]==document.activeElement) {
            return i
        }
    }
    return -1
}

$(document).ready(function() {
    $('#code').linedtextarea();
    $('#code').attr('first', 'off');
    if (!WebAssembly || !WebAssembly.instantiate) {
        $('#run').val('Unsupported Browser');
        $('#controls input').attr('disabled', true);
        return;
    }

    playground({
	codeEl: '#code',
	outputEl: '#output',
	runEl: '#run',
	enableHistory: false,
	enableShortcuts: true,
        transport: {
            Run: (body, output) => {
                const decoder = new TextDecoder('utf-8');
		const encoder = new TextEncoder('utf-8');
		goStderr = (buf) => {
                    output({
                        Kind: 'stderr',
                        Body: decoder.decode(buf),
                    });
                };
	    }
	}
    });
    
		    $('#controls input').attr('disabled', false);                   
});

// Called from the Go side when the program stops at a breakpoint: marks the line and shows the variables.
function debugAlert(data){
    debugLog("debugAlert", data)
    if (data.startsWith("Program file")){
        const buggyLine = Number(data.split(/:|\n/)[1].trim())
        if (Number.isInteger(buggyLine) && buggyLine > 0){
            highlightCodeMirrorRow(editor, buggyLine - 1, "grey")
        }
    }
    setTimeout(function() {
        alert(data);
    }, 1);
}


function getLineNum(element){
	// Iterate over the classList of the element and find a class that starts with "line-"
	const className = Array.from(element.classList).find((cls) => cls.startsWith('lineNumber='));
	if (className) {
  	// If a matching class name is found, extract the number part and assign it to a variable
  	const lineNumber = parseInt(className.slice('lineNumber='.length), 10);
  	debugLog('Line number:', lineNumber);
		return lineNumber
	} else {
  	debugLog('No class name starts with "line-"');
		return -1
	}
}


