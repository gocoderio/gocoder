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
    //console.log("WHY lines.length=",lines.length)
    if(lines.length > 1) {
        //no need to include originalCh here because we are replacing the entire line
        return {line: lines.length  + originalLine, ch: lines[lines.length - 1].length};
    }
    return {line: originalLine, ch: str.length + originalCh};
  }

 // async function findBugs() {
 //   await handleFindBugs();
 // }


 //for some reason, the word handle needs to be in the function name
async function handleFindBugs(){
    var comment=editor.getValue()
    console.log("findBugss:: comment=",comment)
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
        console.log("findBugs: aiString=", aiString, "word count=", aiString.split(" ").length);
        //document.querySelector('#output').innerHTML = aiString;
        aiPopup(aiString)
    } catch (error) {
        console.error(error);
    }
}
function resetQuestionBox(){
    document.getElementById("answer-row").innerHTML="" //clear the answer
    document.getElementById("question").rows=2
    document.getElementById("first-row").style.display="block"
    console.log("clear the answer")
    lastAnswer=""
    lastQuestion=""
}

var lastAnswer=""
var lastQuestion=""
async function handleQuestion(level,question){
    console.log("_______________________HQ__________________________")
if(question.startsWith("import \"")){

    return
}

    selectedLevel = level; //beginner, advanced, from wasm_fs.js 
    if (lastAnswer==""){
        //console.log("handleQuestion:: lastAnswer is empty")
        question="I am "+level+" level programmer and have a question about this Go program:"+ editor.getValue() +"\nQuestion: "+question
    }else{
        //console.log("handleQuestion:: lastAnswer is NOT empty")
        question=lastQuestion+"\nAnswer:"+lastAnswer+ "\nQuestion: "+question
    }
    console.log("handleAiQuestion:: question=",question)
    console.log("^^^")
    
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

                console.log("handleQuestion:: aiString=["+aiString+"]")
                lastAnswer=aiString
                lastQuestion=question
                //console.log("handleQuestion:: set lastAnswer=",lastAnswer)
            }else{
                aiString = "Please enter a longer program. The AI needs more text to work with."
            }
        }
        //console.log("handleAiQuestion: aiString=", aiString, "word count=", aiString.split(" ").length);
        //document.querySelector('#output').innerHTML = aiString;
        
        aiPopup(aiString)
    } catch (error) {
        console.error(error);
    }
}

function showAnswerAndForm(aiString){
    //console.log("showAnswerAndForm:: aiString=",aiString)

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
    console.log("showAnswerAndForm:: qa is null")
}
//document.getElementById("question-area").replaceChild(questionTextarea,document.getElementById("question"))
// Create the "Ask" button
const askButton = document.createElement('button');
askButton.type = 'button';
askButton.id = 'askButton';
askButton.style.width = '50px';

askButton.textContent = 'Ask';

// Attach the event listener to the new "Ask" button
askButton.addEventListener('click', function () {
    //askButton
    console.log("call handleQuestion")
    handleQuestion(selectedLevel, questionTextarea.value);
});


document.getElementById("button-row").replaceChild(askButton,document.getElementById("askButton"))

//const containerDiv = document.createElement('div');
//containerDiv.style.cssText = 'width:100%;margin-left:10px;margin-top:8px;height:200px;overflow-y:scroll';
// Append elements to the container div
//containerDiv.innerHTML = aiString;
////containerDiv.appendChild(questionTextarea);
//containerDiv.appendChild(askButton);

// Replace the content of the modalAnswer element
/*
modalAnswer = document.getElementById("modal-answer")
modalAnswer.innerHTML = "";
modalAnswer.style.display = "inline-block"
modalAnswer.style.width = "400px"
console.log("bottom=",modalAnswer.bottom)
modalAnswer.bottom = "0px"
modalAnswer.appendChild(containerDiv);
modalAnswer.id="answer"
*/

document.getElementById("answer-row").innerHTML=aiString


}
function aiPopup(aiString){
    rightResizeOutputHeight() //this is to set the bottom of the modal conatoner on the line
       
    //modalContainer = document.getElementById("modal-container")
    //modalContainer.innerHTML = `<div id="modal-content" style="width:100%;height:200px;overflow-y:scroll">` + aiString + `</div>`
    document.getElementById("modal-container").style.display='block'
    
    //modalContent = document.getElementById("modal-content").style.display='none'
    document.getElementById("first-row").style.display='none'
    showAnswerAndForm(aiString)
/*
    modalAnswer = document.getElementById("modal-answer")
    modalAnswer.innerHTML = `<div style="width:100%;margin-left:10px;margin-top:8px;height:200px;overflow-y:scroll">` + aiString + `   
                <textarea rows="2"  style="padding-top:5px;vertical-align:middle;width:395px" type="text" id="question" autocorrect="off"></textarea>
                  <button id="askButton" type="button" style="width:50px">Ask follow-up question</button>
    </div>
    `
    showAnswerAndForm(aiString)

    document.getElementById("askButton").addEventListener("click", function() {
        handleQuestion(selectedLevel, "ask again#2 "+document.querySelector("#question").value);
      });
      */

    modalButton = document.getElementById("modal-button")
    modalButton.value = "Close"
    modalButton.style.visibility = "visible"
/*
    modalContainer.style.display = "inline-block"
    modalContainer.style.width = "400px"
    console.log("bottom=",modalContainer.bottom)
    modalContainer.bottom = "0px"

    modalAnswer.style.display = "inline-block"
    modalAnswer.style.width = "400px"
    console.log("bottom=",modalAnswer.bottom)
    modalAnswer.bottom = "0px"
*/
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
                console.log("start lineNumberElement=",lineNumberElement)
                lineNumberElement.innerHTML = '<img src="img/gear-999.gif" style="width:30px; height: 30px;margin-top:-5px;" />'; //spinner
            }

            ai=await getAiString("What does this Go code do? ", data,returnAll)
            aiPopup(ai)
            if (lineNumberElement) {
                console.log("stop lineNumberElement=",lineNumber)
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
                //console.log("endRow=",endRow)
                if (endRow>0 && (endRow-row >1 || editor.getLine(endRow).length>3)){
                    //we skip the first line for now because it is just the package main

                    /*
                    const rect = element.getBoundingClientRect();
                    const x = event.clientX - rect.left;
                    const y = event.clientY - rect.top;
                    const charIndex = x / element.clientWidth * element.textContent.length;
                    const char = element.textContent.charAt(charIndex);
                    console.log("char=",char,"x",x,"y",y)
                    if (char === "•") {
                        //element.innerHTML='<span style="color: red;">•🤔</span>';
                        element.innerHTML='<span style="color: red;">🤔</span>';
                    } else {
                        //element.innerHTML='•🤔';
                        element.innerHTML='🤔';
                    }
                    */

                    element.innerHTML='🤔';
                    element.style.cursor = "pointer";
                    editor.markText({line: row, ch: 0}, {line: endRow, ch: editor.getLine(endRow).length}, {className: "highlight"});
                }
            }
        }
    });
    parent.addEventListener('mouseout', function(event) {
        //const element = event.target.closest('.CodeMirror-linenumber');
        //if (element) {
         //   element.innerHTML=element.getAttribute("rowNumber")
        //}
        //console.log("MOuseout event=",event.fromElement)
        if (event.fromElement.innerHTML=='🤔'){
            event.fromElement.innerHTML=event.fromElement.getAttribute("rowNumber") //remove the question emoji and put the row number back
        }
        const marks = editor.getAllMarks();
        //console.log("marks=",marks)
        for (let i = 0; i < marks.length; i++) {
            if (marks[i].className === "highlight") {
                marks[i].clear();
            }
        }
    });

    editor.on("keydown", async function (cm, event) {
        //alert("code="+window.event.keyCode)
        //console.log("key=",event.keyCode,"editor.getCursor=",editor.getCursor(),"aiString.length=",aiString.length)
        rowNumber = editor.getCursor().line;
        //oPos=editor.getCursor()
        

        //console.log("START oPos=",oPos)
        let lineHandle = editor.getLineHandle(rowNumber);
        editor.removeLineClass(lineHandle, 'wrap', 'red'); //cleanup,clear red highlight from prior run of buggy code
        editor.removeLineClass(lineHandle, 'wrap', 'grey'); //cleanup,clear grey highlight from prior run of buggy code
        let lineNo=editor.getCursor().line
        let ch=editor.getCursor().ch
        let line = editor.getLine(lineNo)
        console.log("line.length=",line.length,"ch=",ch)
        /*    
        if (event.keyCode == 9 && aiString.length>0){
            //tab key - aiString will only get set for pro users
            event.preventDefault();
            //line=editor.getCursor().line
            //ch=editor.getCursor().line
            let oPos = {line: line, ch: ch};
            let endingPos=getLineAndCharPos(oPos,aiString)
            console.log("KEEP ai suggestion: tab key aiString=",aiString,endingPos)
            cm.setCursor(endingPos);
            aiString="" //reset
        }else if(aiString.length>0){
            //any other key - aiString will only get set for pro users
            //clear ai suggestion if user does not hit tab key
            console.log("clear ai suggestion aiString.length=",aiString.length,"cm.getCursor",cm.getCursor())
            //line=editor.getCursor().line
            //ch=editor.getCursor().line
            console.log("clear ai suggestion aiString.length=",aiString.length,"line=",line,"ch=",ch)
            let oPos = {line: line, ch: ch};
            endingPos=getLineAndCharPos(oPos,aiString)
            console.log("clear ai = getLineAndCharPos(aiString)=endingPos",aiString,endingPos)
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
            //const lineNo=editor.getCursor().line

            const startPos = { line: 0, ch: 0 };
            const endPromptPos = { line: lineNo, ch: editor.getLine(lineNo).length };
            let code = editor.getRange(startPos, endPromptPos);



           
            //console.log("lineNo=",lineNo,"code=",code)

            returnAll=false //we just want the function block back
            //document.getElementById('askButton').innerHTML = '<img src="img/gear.gif" style="width: 16px; height: 16px;" />'; //spinner

            const lineNumberElement = cm.display.lineDiv.getElementsByClassName('CodeMirror-linenumber')[lineNo];
            if (lineNumberElement) {
                //console.log("start lineNumberElement=",lineNumberElement)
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
                console.log("added newline at the top")
            }

            if (lineNumberElement) {
                console.log("stop lineNumberElement=",lineNo)
                lineNumberElement.innerHTML = lineNo+1; //revert back to line number
            }
//            document.getElementById('askButton').innerHTML = "Ask";
            console.log("ai=",ai)
            /*
            let comment = line.trim();
//            const aiString=await fetch("https://app.gocoder.io/ai?q="+encodeURIComponent("Complete the fuction in Go: "+comment)).then(res => res.text())            
            let newLine = aiString.replace(/^(.*\n)*(?=^func )/gms, ""); //removes all the characters before the word "^func ",then trims the string of trailing whitespace
            */
            
            //lineNo=editor.getCursor().line
            //console.log("lineNo=",lineNo,"line=",line)
            ch=editor.getCursor().ch
            //let pos = { line: lineNo, ch: 0}; //line.length }; //replace the entire line
//            originalPos = { line: lineNo, ch: ch };

            endingPos=getLineAndCharPos(endPromptPos,ai)
            
            editor.replaceRange(ai+"\n", endPromptPos,{line: lineNo+1, ch: 0});
  //          console.log("EDITOR, pos=",pos,"newLine=",ai,"ai.length=",ai.length,"originalPos=",originalPos,"endingPos=",endingPos)
            console.log("EDITOR, ai.length=",ai.length,"endPromptPos=",endPromptPos,"endingPos=",endingPos)
           // cm.markText(pos, { line: pos.line, ch: pos.ch + newLine.length }, {
           //     className: "inserted-text"
           // });
        }

        if (event.keyCode == 13) {
            //13 is enter key. control-key command-enter / command-return to run the code. escape key to close the file menu
            var char = (event.metaKey ? '⌘-' : '') + String.fromCharCode(event.keyCode) //keycode mapping keymap command-enter in the editor so the meta-enter key to call runner
                console.log('char='+char+' keyConde='+event.keyCode+' char[0]='+char.charCodeAt(0)+' char[1]='+char.charCodeAt(1)+"char[2]="+char.charCodeAt(2)+"char.len="+char.length)
            if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == '\r' && event.shiftKey ){
            //with shift key means to run test
            console.log("----------------------------")
            console.log("call gorunner test!!"+event.keyCode)
            runner("test")
            }else if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == '\r'){
            console.log("----------------------------")
            console.log("call gorunner run!!"+event.keyCode)
            document.querySelector('#output').innerHTML = '' //kludge to clear the output before starting- would be better to get this working in the runner function
            runner("run")
            }
        }else if (event.keyCode == 83){
            //116='s' 83=S
            var char = (event.metaKey ? '⌘-' : '') + String.fromCharCode(event.keyCode)
            console.log('char='+char+' keyConde='+event.keyCode+' char[0]='+char.charCodeAt(0)+' char[1]='+char.charCodeAt(1)+"char[2]="+char.charCodeAt(2)+"char.len="+char.length)
            if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == 'S'){
            event.preventDefault();
            console.log("----------------------------")
            console.log("call gorunner save!!"+event.keyCode)
            //save file
            saveFile()

            }
        }else if (event.keyCode == 37 && editor.getCursor().line==0 && editor.getCursor().ch==0) {
            //if cursor is in top left corner and user presses left arrow, then go back to the file menu
            //alert("1classname="+document.activeElement.className+" id="+document.activeElement.id+" tagname="+document.activeElement.tagName)
        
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
       //if (changeObj && changeObj.from && changeObj.from.line) {
        let lineHandle = editor.getLineHandle(changeObj.from.line);
        editor.removeLineClass(lineHandle, 'wrap', 'highlight-line');  
        //}
    });
/*
    if(checkPro()){
        let timer
        let prevLine
        editor.on("change", async function(cm, change) {
            //clearTimeout(timer);
            let line = cm.getLine(change.from.line);
            if (!line.startsWith("// ") && !line.startsWith("func ")) return;
            if(line===prevLine) return

            // read key press
            let key = change.text[0];
            console.log("key=",key)
            if (key !== '\t') return;
//            if(!line.endsWith("\t")) return //only trigger on tab key
            let comment = line.trim();
                
//            const aiString=await fetch("https://app.gocoder.io/ai?q="+encodeURIComponent("Complete the fuction in Go: "+comment)).then(res => res.text())
            let newLine = aiString; //gets a newline automatically from the api response
            let pos = { line: change.from.line, ch: line.length };
            line=cm.getCursor().line
            ch=cm.getCursor().ch
            let poso = { line: line, ch: ch };
            originalPos = { line: line, ch: ch };
            
            cm.replaceRange(newLine, pos);
            cm.markText(pos, { line: pos.line, ch: pos.ch + newLine.length }, {
                className: "inserted-text"
            });

        });
    }
    */

    // Bind the search function to a button click event
/*
    var searchBtn = document.getElementById("search-btn");
    searchBtn.addEventListener("click", function() {
     var searchTerm = document.getElementById("search-term").value;
     var cursor = editor.getDoc().getCursor();
     var result = editor.getDoc().find(searchTerm, cursor, true);
      alert("Found " + result.length + " matches");
      handleSearchResults(result);
    });
*/
}); //end OnReady


//function handleSearchResults(result) {
//  if (result) {
//    editor.getDoc().setCursor(result.from);
//    editor.getDoc().setSelection(result.from, result.to);
//  } else {
//    alert("No more matches found");
//  }
//}

/*
function replaceSelection(cm, active, startEnd, url) {
    if (url) {
        var text = url;
    } else {
        var text = cm.getLine(active.line);
    }
    var start = {
        line: active.line,
        ch: text.length
    };
    var end = {
        line: active.line,
        ch: text.length
    };
    cm.replaceRange(text, start, end);
}
*/

async function getAiString(prompt,comment,returnAll=false){ 
    comment = comment.trim();
    const encodedComment=encodeURIComponent(prompt+comment) //should include space after the prompt
    var aiString=`Example message (only for localhost testing): func swap(x, y string) (string, string) { return y, x } This Go code defines a function named "main" and defines a function named "swap". The main function calls the swap function, passing in two strings, "hello" and "world". The swap function then swaps the two strings and returns them. Finally, the main function prints out the two strings, in their swapped order, "world hello".`
    if (window.location.hostname !== "localhost"){
        aiString=await fetch("https://gocoder.io/ai?q="+encodedComment).then(res => res.text())
    }
    console.log("aiString=",aiString)
//    document.getElementById('spinner').style.display = 'none';
  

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
      console.log("line=",line)
      const lineStripped = line.replace(/\s+/g, ''); //strip whitespace
      const prefixStripped = prefix.replace(/\s+/g, ''); //strip whitespace funcreverseString(sstring)string
      if (lineStripped.startsWith(prefixStripped)) {
        console.log("x")
        output += line+"\n"
        //output += line.substring(prefix.length).trim();
      } else if (output && line.startsWith('}')) {
        output += line +"\n"
        console.log("y")
        break;
      } else if (output) {
        console.log("z")
        output += line +"\n"
      } 
    }
  //console.log("output=",output)
    return output;
}
function findEndRowOfCodeBlock(str, startingRow) {
    
    //console.log("str=",str)
    //console.log("startingRow=",startingRow)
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
        //console.log("LINES[",i,"]=",lines[i])
       
      if (lines[i].startsWith('}')) {
       // console.log("LINES[",i,"]=",lines[i])
        //console.log("found endLine=",i)
    
        return i
      } 
    }
    //console.log("endLine=",endLine)
    return startingRow;
}


document.onkeydown = function(evt) {
    //console.log("FUNC key=",evt.keyCode,"num buttons=",document.getElementById('fileDirs').getElementsByTagName('button').length)

    if (event.keyCode == 27 ) {
        //esc-key escape key to toggle the file menu
        toggleNavigation(); //show the file menu on the left (first time it will be hidden)
    }
   // alert("classname="+document.activeElement.className+" id="+document.activeElement.id+" tagname="+document.activeElement.tagName)
    if (document.activeElement.className=="leftColumn") {
        //console.log("FUNC key=",evt.keyCode)
        if (event.keyCode == 38 ) {
            //up-key to move up the file menu
            event.preventDefault();
            //document.getElementById('fileDirs').getElementsByTagName('button')[0].focus()
            lastButton=document.getElementById('fileDirs').getElementsByTagName('button').length-1
            activeButton=findActiveButton()
            console.log("activeButton="+activeButton+" lastButton="+lastButton)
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
            console.log("activeButton="+activeButton+" lastButton="+lastButton+" nextActiveButton="+nextActiveButton)
            if (nextActiveButton>lastButton || nextActiveButton<0) {
                nextActiveButton=0 //wrap around to the top (the indexOf will also return -1 if not found)
            }
            document.getElementById('fileDirs').getElementsByTagName('button')[nextActiveButton].focus()    
        }else if (event.keyCode == 37) {
            //ArrowBack left-key to move back down the file menu closer to /home (left arrow)
            event.preventDefault();
            console.log("AA")
            if (fromEditor) {
                console.log("BB")
                buttonName=document.getElementById("fileName").innerHTML
                console.log("FUNC cc.js here currentPath",currentPath,",",buttonName)
                pathOpen(currentPath,buttonName,false) //may need to change this back to true for better arrow key flow
                showFiles()
                fromEditor=false
            }else{
                console.log("CC")
                arr = currentPath.split("/")
                buttonName=arr[arr.length-1]
                
                console.log("FUNC cc.js here backPath",backPath,"currentPath",currentPath,"buttonName=",buttonName)
                pathOpen(backPath,buttonName,false)  //may need to change this back to true for better arrow key flow
            }
            console.log("DD")


        }else if (event.keyCode == 39 ) {
            //ArrowForward right-key to move forward up the file menu closer to the files at the end (right arrow), same effect as a click or enter key
            event.preventDefault();
            document.activeElement.click()
        }
    }
    //console.log("FUNC YO cc.js ",evt.keyCode);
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
    //initSharing({
    //    codeEl: '#code',
    //    shareEl: '#share',
    //    shareURLEl: '#shareURL',
    //});
    $('#code').linedtextarea();
    $('#code').attr('first', 'off');
    if (!WebAssembly || !WebAssembly.instantiate) {
        $('#run').val('Unsupported Browser');
        $('#controls input').attr('disabled', true);
        return;
    }
 
    let cmds = {};
    let saveResult = {}; //unused , this is a placeholder to cache the compiled wasm instances in a hash table
    
    const exec = (wasm, name, args) => new Promise((resolve, reject) => {
        alert("WUT")
        const go = new Go();
        go.exit = resolve;
        go.argv = go.argv.concat(args || []);
	WebAssembly.instantiate(wasm, go.importObject).then((result) => go.run(result.instance)).catch(reject);
    });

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

function addLinkToLineNumber(lineNumber, character) {
    var link="<a title='explain function' style='filter:grayscale(100%)' onclick='alert(\"hello "+lineNumber+"\")'>"+character+"</a>"
    document.querySelector('.CodeMirror-code > div:nth-child('+lineNumber+') >div >div').innerHTML=link
}
/*
editor.addLineClass(lineNumber, 'background', 'my-custom-class');
editor.on('gutterClick', function(cm, lineNumber, gutter) {
    if (gutter === 'CodeMirror-linenumbers') {
        alert('line='+lineNumber);
    }
});
*/
function addLinksToLineNumbers(character) {
    var lineNumber=1
    //var character="a"
    for (i=0;i<document.querySelector('.CodeMirror-code').childElementCount;i++) {
        addLinkToLineNumber(lineNumber,character)
        lineNumber++
      //  character=String.fromCharCode(character.charCodeAt(0) + 1);
    }
}

function debugAlert(data){
   console.log("!!debugAlert!! deta=",data)
    
   if (data.startsWith("Program file")){
   let arr = data.split(/:|\n/);
   //let arr = data.split(":");
    console.log("arr.length=",arr.length)
        console.log("1111 arr[1]=["+arr[1].trim()+"]")

        buggyLine=Number(arr[1].trim())
        console.log("222 buggyLine=",buggyLine)
        if ( typeof buggyLine === "number"){ //if it is a number, then it is a line number
          console.log("C Program error: "+buggyLine)
          highlightCodeMirrorRow(editor,buggyLine - 1,"grey") //mark the first buggy line
          console.log("BSJS")
        }
        console.log("333")

    }
    
    console.log("444")

    setTimeout(function() {
        console.log("WTF",data)
        alert(data);
        //editor.removeLineClass(lineHandle, 'wrap', 'grey'); //cleanup,clear grey highlight from prior run of buggy code
        //elements = document.querySelectorAll('.grey');
        /*
        for (let i = 0; i < elements.length; i++) {
            console.log("stupid") //do not remove, javascript needs this to work

            setTimeout(function() {
                elements[i].classList.remove('grey'); //cleanup,clear grey highlight from prior run
            }, 0);

        }
        */
    }, 1);
}


function getLineNum(element){
	// Iterate over the classList of the element and find a class that starts with "line-"
	const className = Array.from(element.classList).find((cls) => cls.startsWith('lineNumber='));
	if (className) {
  	// If a matching class name is found, extract the number part and assign it to a variable
  	const lineNumber = parseInt(className.slice('lineNumber='.length), 10);
  	console.log('Line number:', lineNumber);
		return lineNumber
	} else {
  	console.log('No class name starts with "line-"');
		return -1
	}
}

/*
let timer
editor.on("change", function(cm, change) {
    clearTimeout(timer);
  
    let line = cm.getLine(change.from.line);
    if (!line.startsWith("// ")) return;
  
    timer = setTimeout(function() {
      let comment = line.slice(2).trim();
      console.log("comment=",comment)
      if (comment.length === 0) return;
  
      let newLine = " Inserted text: " + comment;
      cm.replaceRange(newLine + "\n", { line: change.from.line + 1, ch: 0 });
    }, 2000);
  });
  */

