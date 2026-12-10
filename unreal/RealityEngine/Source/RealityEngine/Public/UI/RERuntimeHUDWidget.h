#pragma once
#include "CoreMinimal.h"
#include "Blueprint/UserWidget.h"
#include "RERuntimeHUDWidget.generated.h"

class UREWorldManagerSubsystem;

UCLASS()
class REALITYENGINE_API URERuntimeHUDWidget : public UUserWidget
{
    GENERATED_BODY()
public:
    void SetToolsOpen(bool bOpen) { bToolsOpen = bOpen; }
protected:
    virtual TSharedRef<SWidget> RebuildWidget() override;
private:
    UREWorldManagerSubsystem* GetManager() const;
    bool bToolsOpen = false;
};
