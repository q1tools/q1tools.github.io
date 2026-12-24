// Shared by the tool pages: small things every page that takes files should get right.
(() => {
    // A file dropped beside the drop box would make the browser leave the page and open the
    // file, losing any work. Drop boxes call preventDefault() themselves, so only strays get here.
    function ignoreStrayDrop(event) {
        const types = event.dataTransfer ? Array.from(event.dataTransfer.types) : [];
        if (event.defaultPrevented || !types.includes('Files')) return;
        if (event.target.closest && event.target.closest('input[type="file"]')) return; // takes drops itself
        event.preventDefault();
        event.dataTransfer.dropEffect = 'none';
    }
    window.addEventListener('dragover', ignoreStrayDrop);
    window.addEventListener('drop', ignoreStrayDrop);

    // Browsers report no change when the same file is picked twice. Clearing the last choice
    // lets someone edit a file and pick it again. data-keep-file marks inputs that show their file name.
    document.addEventListener('click', event => {
        const input = event.target;
        if (input.matches && input.matches('input[type="file"]:not([data-keep-file])')) input.value = '';
    }, true);

    // Let Enter and Space open drop boxes marked up as buttons
    document.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
        const target = event.target;
        if (target.matches && target.matches('[role="button"][tabindex]:not(a, button)')) {
            event.preventDefault();
            target.click();
        }
    });
})();
